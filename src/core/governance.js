'use strict';

const { randomUUID } = require('node:crypto');
const { canonicalJson, hashOf, deepClone } = require('./canonical');
const {
  ACTIONS,
  DEFAULT_POLICY,
  normalizePolicy,
  evaluateScope,
  evaluateReleaseGate,
  approvalLane,
  detectInjectionMarkers,
  quoteUntrusted,
  projectOf,
} = require('./policy');

// Governance engine: the only path from an agent request to a Jira write.
//
//   agent (Rovo / MCP action)          human (Jira UI resolver)
//   checkWritePolicy  (dry run)        approveProposal  -> snapshot -> apply -> attribution comment
//   proposeIssueChange (stage only)    rejectProposal
//   listPendingProposals               rollbackProposal -> restore snapshot (workflow-aware)
//
// Agents can only stage. Approve, reject and rollback require actor.kind === 'human',
// and the handler layer sets kind from the entry point, never from a payload.

const POLICY_KEY = 'policy:current';
const proposalKey = (id) => `proposal:${id}`;
const decisionKey = (id) => `decision:${id}`;
const snapshotKey = (id) => `snapshot:${id}`;
const rollbackKey = (id) => `rollback:${id}`;

const ISSUE_KEY_PATTERN = /[A-Za-z][A-Za-z0-9_]*-\d+/g;

function parseIssueKeys(input) {
  return [...new Set((String(input || '').match(ISSUE_KEY_PATTERN) || []).map((k) => k.toUpperCase()))];
}

function validateFieldValues(fields) {
  const errors = [];
  const isStringList = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s.trim().length > 0);
  for (const [field, value] of Object.entries(fields)) {
    switch (field) {
      case 'summary':
        if (typeof value !== 'string' || !value.trim() || value.length > 255) errors.push('summary must be a non-empty string up to 255 characters');
        break;
      case 'priority':
        if (typeof value !== 'string' || !value.trim()) errors.push('priority must be a priority name');
        break;
      case 'assignee':
        if (value !== null && (typeof value !== 'string' || !value.trim())) errors.push('assignee must be an account id or null');
        break;
      case 'labels':
        if (!isStringList(value) || value.some((s) => /\s/.test(s))) errors.push('labels must be a list of labels without spaces');
        break;
      case 'fixVersions':
        if (!isStringList(value)) errors.push('fixVersions must be a list of version names');
        break;
      case 'duedate':
        if (value !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) errors.push('duedate must be YYYY-MM-DD or null');
        break;
      default:
        break; // Unknown fields are rejected by the scope check, not here.
    }
  }
  return errors;
}

function pick(object, keys) {
  const out = {};
  for (const key of keys) out[key] = object[key] === undefined ? null : deepClone(object[key]);
  return out;
}

function sameValue(a, b) {
  return canonicalJson(a) === canonicalJson(b);
}

function describeChanges(proposal) {
  const parts = Object.keys(proposal.changes.after).map(
    (field) => `${field}: ${JSON.stringify(proposal.changes.before[field])} -> ${JSON.stringify(proposal.changes.after[field])}`,
  );
  if (proposal.changes.transition) {
    parts.push(`status: ${JSON.stringify(proposal.changes.transition.fromStatus)} -> ${JSON.stringify(proposal.changes.transition.toStatus)}`);
  }
  return parts.join('; ');
}

function actorRef(actor) {
  const ref = { kind: actor.kind, accountId: actor.accountId || null, channel: actor.channel || null };
  if (actor.displayName) ref.displayName = actor.displayName;
  return ref;
}

function formatHumanAttribution(actor) {
  return actor.displayName ? `${actor.displayName} (account ${actor.accountId})` : `account ${actor.accountId}`;
}

function createGovernance({ store, jira, ledger, clock = () => new Date().toISOString(), idGen = () => randomUUID() }) {
  async function getPolicy() {
    return normalizePolicy((await store.get(POLICY_KEY)) || DEFAULT_POLICY);
  }

  async function savePolicy(input, actor) {
    requireHuman(actor);
    const policy = normalizePolicy(input);
    await store.set(POLICY_KEY, policy);
    const entry = await ledger.append({
      type: 'POLICY_UPDATED',
      actor: actorRef(actor),
      subject: 'policy',
      detail: { policyHash: hashOf(policy), mode: policy.mode, allowedProjects: policy.allowedProjects },
    });
    return { status: 'SAVED', policy, ledgerIndex: entry.index };
  }

  function requireHuman(actor) {
    if (!actor || actor.kind !== 'human' || !actor.accountId) {
      const error = new Error('This operation requires a signed-in human in the Jira UI');
      error.code = 'HUMAN_REQUIRED';
      throw error;
    }
  }

  // Shared evaluation for checkWritePolicy and proposeIssueChange.
  // Order matters: everything decidable from the request alone is decided before
  // any Jira read, so out-of-scope projects are never fetched.
  async function evaluate({ issueKey, fields = {}, targetStatus = null, operation = 'UPDATE' }) {
    const policy = await getPolicy();
    const keys = parseIssueKeys(issueKey);
    const fieldNames = Object.keys(fields || {});
    if (!keys.length) return { outcome: 'INVALID_INPUT', errors: ['issueKey must contain a Jira issue key such as DEMO-12'] };

    const op = String(operation || 'UPDATE').toUpperCase();
    let action = ACTIONS.UPDATE;
    if (op === 'DELETE') action = ACTIONS.DELETE;
    else if (op !== 'UPDATE') return { outcome: 'INVALID_INPUT', errors: [`Unsupported operation ${op}`] };
    else if (keys.length > 1) action = ACTIONS.BULK_UPDATE;
    else if (targetStatus && !fieldNames.length) action = ACTIONS.TRANSITION;

    const preScope = evaluateScope(policy, { action, issueKeys: keys, projectKey: projectOf(keys[0]), issueType: null, fieldNames });
    if (preScope.decision !== 'ALLOWED') {
      return { outcome: 'DENIED_OUT_OF_SCOPE', policy, issueKey: keys.join(','), reasons: preScope.reasons };
    }

    const valueErrors = validateFieldValues(fields);
    if (valueErrors.length) return { outcome: 'INVALID_INPUT', errors: valueErrors };

    const issue = await jira.getIssue(keys[0]);
    if (!issue) return { outcome: 'NOT_FOUND', errors: [`Issue ${keys[0]} was not found or is not visible`] };

    // Re-check with metadata from Jira itself (the issue may have moved projects).
    const scope = evaluateScope(policy, { action, issueKeys: keys, projectKey: issue.projectKey, issueType: issue.issueType, fieldNames });
    if (scope.decision !== 'ALLOWED') {
      return { outcome: 'DENIED_OUT_OF_SCOPE', policy, issueKey: issue.key, reasons: scope.reasons };
    }

    let target = null;
    let gate = null;
    if (targetStatus) {
      const transitions = await jira.getTransitions(issue.key);
      const match = transitions.find((t) => String(t.to.name).toLowerCase() === String(targetStatus).toLowerCase());
      if (!match && String(targetStatus).toLowerCase() !== String(issue.status).toLowerCase()) {
        return {
          outcome: 'TRANSITION_UNAVAILABLE',
          errors: [`No workflow transition from ${issue.status} to ${targetStatus}`],
          available: transitions.map((t) => t.to.name),
        };
      }
      target = match ? { name: match.to.name, statusCategory: match.to.statusCategory } : { name: issue.status, statusCategory: issue.statusCategory };
      gate = evaluateReleaseGate(policy, issue, target);
      if (gate.decision === 'BLOCKED_RELEASE_GATE') {
        return { outcome: 'BLOCKED_RELEASE_GATE', policy, issue, gate };
      }
    }

    const changedFields = fieldNames.filter((f) => !sameValue(issue.fields[f] ?? null, fields[f]));
    const transition =
      target && target.name !== issue.status
        ? { fromStatus: issue.status, fromCategory: issue.statusCategory, toStatus: target.name, toCategory: target.statusCategory }
        : null;

    return { outcome: 'ALLOWED', policy, issue, gate, changedFields, transition, fields };
  }

  async function recordEvaluation(result, actor, dryRun) {
    const subject = result.issue ? result.issue.key : result.issueKey || null;
    if (result.outcome === 'DENIED_OUT_OF_SCOPE') {
      return ledger.append({ type: 'DENIED_OUT_OF_SCOPE', actor: actorRef(actor), subject, detail: { dryRun, reasons: result.reasons.map((r) => r.code) } });
    }
    if (result.outcome === 'BLOCKED_RELEASE_GATE') {
      return ledger.append({
        type: 'BLOCKED_RELEASE_GATE',
        actor: actorRef(actor),
        subject,
        detail: { dryRun, targetStatus: result.gate.targetStatus, blockers: result.gate.blockers.map((b) => `${b.code}:${b.issueKey}`) },
      });
    }
    if (result.outcome === 'ALLOWED' && dryRun) {
      return ledger.append({ type: 'ALLOWED', actor: actorRef(actor), subject, detail: { dryRun, fields: result.changedFields, transition: !!result.transition } });
    }
    return null;
  }

  function publicResult(result, extra = {}) {
    const out = { status: result.outcome, ...extra };
    if (result.reasons) out.reasons = result.reasons;
    if (result.errors) out.errors = result.errors;
    if (result.available) out.availableStatuses = result.available;
    if (result.gate) out.releaseGate = result.gate;
    return out;
  }

  async function checkWritePolicy({ issueKey, fields = {}, targetStatus = null, operation = 'UPDATE', depth = 1, actor }) {
    const result = await evaluate({ issueKey, fields, targetStatus, operation });
    const entry = await recordEvaluation(result, actor, true);
    const extra = { dryRun: true, ledgerIndex: entry ? entry.index : null };
    if (result.issue && result.outcome !== 'DENIED_OUT_OF_SCOPE') {
      extra.dependencies = await inspectDependencies(result.issue, result.policy, depth);
    }
    if (result.outcome === 'ALLOWED') {
      extra.wouldChange = { fields: result.changedFields, transition: result.transition };
      extra.next = 'Call propose_issue_change to stage this change for human approval in Jira.';
    }
    return publicResult(result, extra);
  }

  // Link walk around an issue. Linked issues in projects outside the allowlist
  // are reported by key only and never fetched.
  async function inspectDependencies(rootIssue, policy, depth = 1) {
    const maxDepth = Math.min(Math.max(Number(depth) || 1, 1), 3);
    const nodes = new Map([[rootIssue.key, { key: rootIssue.key, status: rootIssue.status, depth: 0 }]]);
    const edges = [];
    let frontier = [rootIssue];
    for (let level = 1; level <= maxDepth && frontier.length; level += 1) {
      const next = [];
      for (const issue of frontier) {
        for (const link of issue.links || []) {
          const inScope = policy.allowedProjects.includes(String(link.projectKey).toUpperCase());
          edges.push({ from: issue.key, to: link.key, type: link.type, direction: link.direction });
          if (nodes.has(link.key)) continue;
          if (!inScope) {
            nodes.set(link.key, { key: link.key, redacted: true, reason: 'PROJECT_NOT_ALLOWED', depth: level });
            continue;
          }
          nodes.set(link.key, {
            key: link.key,
            status: link.status,
            statusCategory: link.statusCategory,
            issueType: link.issueType,
            priority: link.priority,
            depth: level,
          });
          if (level < maxDepth) {
            const fetched = await jira.getIssue(link.key);
            if (fetched) next.push(fetched);
          }
        }
      }
      frontier = next;
    }
    const rootLinks = rootIssue.links || [];
    return {
      depth: maxDepth,
      openBlockers: rootLinks.filter((l) => l.direction === 'inward' && l.type === 'Blocks' && l.statusCategory !== 'done').map((l) => l.key),
      downstream: rootLinks.filter((l) => l.direction === 'outward' && l.type === 'Blocks').map((l) => l.key),
      nodes: [...nodes.values()],
      edges,
    };
  }

  async function proposeIssueChange({ issueKey, fields = {}, targetStatus = null, rationale = '', operation = 'UPDATE', actor }) {
    const result = await evaluate({ issueKey, fields, targetStatus, operation });
    if (result.outcome !== 'ALLOWED') {
      const entry = await recordEvaluation(result, actor, false);
      return publicResult(result, { ledgerIndex: entry ? entry.index : null });
    }
    if (!result.changedFields.length && !result.transition) {
      return { status: 'NO_CHANGE', detail: 'The issue already has these values' };
    }

    const { issue, policy } = result;
    const untrustedTextFlags = detectInjectionMarkers(issue.description, rationale, ...(issue.comments || []).map((c) => c.body));
    const after = pick(fields, result.changedFields);
    const before = pick(issue.fields, result.changedFields);
    const proposal = {
      id: idGen(),
      status: 'PENDING_APPROVAL',
      issueKey: issue.key,
      summary: issue.fields.summary,
      projectKey: issue.projectKey,
      issueType: issue.issueType,
      proposer: actorRef(actor),
      checks: {
        scope: 'PASS',
        openBlockers: (issue.links || []).filter((l) => l.direction === 'inward' && l.type === 'Blocks' && l.statusCategory !== 'done').length,
        acceptanceCriteria: Boolean(issue.acceptanceCriteria),
      },
      createdAt: clock(),
      lane: approvalLane(policy, result.changedFields, !!result.transition, untrustedTextFlags),
      changes: { before, after, transition: result.transition },
      base: { fields: before, status: issue.status },
      rationale: quoteUntrusted(rationale),
      untrustedTextMarkers: untrustedTextFlags,
      decision: null,
    };
    if (!(await store.setIfAbsent(proposalKey(proposal.id), proposal))) throw new Error('Proposal id collision');

    const entry = await ledger.append({
      type: 'STAGED',
      actor: actorRef(actor),
      subject: issue.key,
      detail: {
        proposalId: proposal.id,
        lane: proposal.lane,
        diffHash: hashOf(proposal.changes),
        fields: result.changedFields,
        transition: result.transition ? result.transition.toStatus : null,
        untrustedTextFlags: untrustedTextFlags.length,
      },
    });
    return {
      status: 'PENDING_APPROVAL',
      proposalId: proposal.id,
      issueKey: issue.key,
      lane: proposal.lane,
      diff: proposal.changes,
      untrustedTextFlags: untrustedTextFlags.length,
      ledgerIndex: entry.index,
      next: 'A human must approve this in Jira (ScopeLock Hub or the ScopeLock Guard issue panel). Nothing was written to Jira.',
    };
  }

  async function loadProposal(id) {
    const proposal = await store.get(proposalKey(id));
    if (!proposal) {
      const error = new Error(`Proposal ${id} not found`);
      error.code = 'NOT_FOUND';
      throw error;
    }
    return proposal;
  }

  async function guardHuman(actor, proposalId, attempted) {
    try {
      requireHuman(actor);
      return null;
    } catch (error) {
      const entry = await ledger.append({
        type: 'DENIED_OUT_OF_SCOPE',
        actor: actorRef(actor || { kind: 'unknown' }),
        subject: proposalId,
        detail: { attempted, reasons: ['HUMAN_REQUIRED'] },
      });
      return { status: 'DENIED_OUT_OF_SCOPE', reasons: [{ code: 'HUMAN_REQUIRED', detail: error.message }], ledgerIndex: entry.index };
    }
  }

  async function approveProposal(proposalId, actor) {
    const denied = await guardHuman(actor, proposalId, 'APPROVE');
    if (denied) return denied;
    const proposal = await loadProposal(proposalId);

    // First decision wins atomically; repeats are idempotent no-ops.
    const decision = { outcome: 'APPROVE', by: actorRef(actor), at: clock() };
    if (!(await store.setIfAbsent(decisionKey(proposalId), decision))) {
      const existing = await store.get(decisionKey(proposalId));
      const current = await loadProposal(proposalId);
      if (existing.outcome === 'APPROVE') return { status: current.status, proposalId, idempotent: true };
      return { status: 'CONFLICT', proposalId, detail: `Proposal was already ${current.status}` };
    }

    const finish = async (status, ledgerType, detail, extra = {}) => {
      const entry = await ledger.append({ type: ledgerType, actor: actorRef(actor), subject: proposal.issueKey, detail: { proposalId, ...detail } });
      await store.set(proposalKey(proposalId), { ...proposal, status, decision, ...extra });
      return { status, proposalId, ledgerIndex: entry.index, entryHash: entry.entryHash, ...detail };
    };

    const policy = await getPolicy();
    const issue = await jira.getIssue(proposal.issueKey);
    if (!issue) return finish('APPLY_FAILED', 'REJECTED', { reason: 'ISSUE_NOT_FOUND' });

    const fieldNames = Object.keys(proposal.changes.after);
    const scope = evaluateScope(policy, {
      action: proposal.changes.transition && !fieldNames.length ? ACTIONS.TRANSITION : ACTIONS.UPDATE,
      issueKeys: [issue.key],
      projectKey: issue.projectKey,
      issueType: issue.issueType,
      fieldNames,
    });
    if (scope.decision !== 'ALLOWED') {
      return finish('DENIED_AT_APPROVAL', 'DENIED_OUT_OF_SCOPE', { reasons: scope.reasons.map((r) => r.code) });
    }

    // Stale check: someone changed the issue after the agent proposed.
    const currentBase = { fields: pick(issue.fields, fieldNames), status: issue.status };
    if (!sameValue(currentBase, proposal.base)) {
      return finish('STALE', 'REJECTED', { reason: 'STALE_BASE', detail: 'The issue changed after the proposal was created. Ask the agent to propose again.' });
    }

    let transitionId = null;
    if (proposal.changes.transition) {
      const transitions = await jira.getTransitions(issue.key);
      const match = transitions.find((t) => t.to.name === proposal.changes.transition.toStatus);
      if (!match) return finish('APPLY_FAILED', 'REJECTED', { reason: 'TRANSITION_UNAVAILABLE' });
      const gate = evaluateReleaseGate(policy, issue, { name: match.to.name, statusCategory: match.to.statusCategory });
      if (gate.decision === 'BLOCKED_RELEASE_GATE') {
        return finish('BLOCKED_AT_APPROVAL', 'BLOCKED_RELEASE_GATE', { blockers: gate.blockers.map((b) => `${b.code}:${b.issueKey}`) });
      }
      transitionId = match.id;
    }

    const snapshot = {
      proposalId,
      issueKey: issue.key,
      capturedAt: clock(),
      fields: pick(issue.fields, fieldNames),
      status: issue.status,
      statusCategory: issue.statusCategory,
    };
    snapshot.hash = hashOf(snapshot);
    await store.set(snapshotKey(proposalId), snapshot);

    try {
      if (fieldNames.length) await jira.updateFields(issue.key, proposal.changes.after, { actor: actor.accountId });
      if (transitionId) await jira.transitionIssue(issue.key, transitionId, { actor: actor.accountId });
    } catch (error) {
      if (fieldNames.length) await jira.updateFields(issue.key, snapshot.fields, { actor: actor.accountId }).catch(() => {});
      return finish('APPLY_FAILED', 'REJECTED', { reason: 'APPLY_ERROR', error: String(error.message || error) });
    }

    const result = await finish(
      'APPLIED',
      'APPROVED_APPLIED',
      {
        proposer: proposal.proposer,
        approver: actorRef(actor),
        beforeHash: hashOf(proposal.base),
        afterHash: hashOf({ fields: proposal.changes.after, status: proposal.changes.transition ? proposal.changes.transition.toStatus : issue.status }),
        snapshotHash: snapshot.hash,
      },
      { appliedAt: clock(), snapshotHash: snapshot.hash },
    );

    const comment = [
      '[ScopeLock] Change applied after human approval.',
      `Proposed by: AI agent acting for account ${proposal.proposer.accountId || 'unknown'} (${proposal.proposer.channel || 'agent-action'})`,
      `Approved by: ${formatHumanAttribution(actor)}`,
      `Proposal: ${proposalId}`,
      `Changes: ${describeChanges(proposal)}`,
      `Audit ledger entry #${result.ledgerIndex}, sha256 ${result.entryHash}`,
      `Rollback snapshot: sha256 ${snapshot.hash}`,
    ].join('\n');
    await jira.addComment(issue.key, comment, { actor: actor.accountId });
    return result;
  }

  async function rejectProposal(proposalId, actor, reason = '') {
    const denied = await guardHuman(actor, proposalId, 'REJECT');
    if (denied) return denied;
    const proposal = await loadProposal(proposalId);
    const decision = { outcome: 'REJECT', by: actorRef(actor), at: clock() };
    if (!(await store.setIfAbsent(decisionKey(proposalId), decision))) {
      const existing = await store.get(decisionKey(proposalId));
      const current = await loadProposal(proposalId);
      if (existing.outcome === 'REJECT') return { status: current.status, proposalId, idempotent: true };
      return { status: 'CONFLICT', proposalId, detail: `Proposal was already ${current.status}` };
    }
    const entry = await ledger.append({
      type: 'REJECTED',
      actor: actorRef(actor),
      subject: proposal.issueKey,
      detail: { proposalId, reason: String(reason || '').slice(0, 500) },
    });
    await store.set(proposalKey(proposalId), { ...proposal, status: 'REJECTED', decision });
    return { status: 'REJECTED', proposalId, ledgerIndex: entry.index };
  }

  async function rollbackProposal(proposalId, actor) {
    const denied = await guardHuman(actor, proposalId, 'ROLLBACK');
    if (denied) return denied;
    const proposal = await loadProposal(proposalId);
    if (proposal.status !== 'APPLIED' && !proposal.rollback) {
      return { status: 'NOT_APPLIED', proposalId, detail: `Only applied proposals can be rolled back (current: ${proposal.status})` };
    }
    if (!(await store.setIfAbsent(rollbackKey(proposalId), { by: actorRef(actor), at: clock() }))) {
      const current = await loadProposal(proposalId);
      return { status: current.status, proposalId, idempotent: true, rollback: current.rollback || null };
    }

    const snapshot = await store.get(snapshotKey(proposalId));
    const fieldNames = Object.keys(snapshot.fields);
    const before = await jira.getIssue(proposal.issueKey);
    const driftedFields = fieldNames.filter((f) => !sameValue(before.fields[f] ?? null, proposal.changes.after[f]));

    if (fieldNames.length) await jira.updateFields(proposal.issueKey, snapshot.fields, { actor: actor.accountId });

    let workflowLocked = null;
    if (before.status !== snapshot.status) {
      const transitions = await jira.getTransitions(proposal.issueKey);
      const back = transitions.find((t) => t.to.name === snapshot.status);
      if (back) await jira.transitionIssue(proposal.issueKey, back.id, { actor: actor.accountId });
      else {
        workflowLocked = {
          from: before.status,
          to: snapshot.status,
          explanation: `The workflow has no transition from "${before.status}" back to "${snapshot.status}". Field values were restored; status stays "${before.status}" until a Jira admin moves it.`,
          availableStatuses: transitions.map((t) => t.to.name),
        };
      }
    }

    const restored = await jira.getIssue(proposal.issueKey);
    const fieldsByteExact = canonicalJson(pick(restored.fields, fieldNames)) === canonicalJson(snapshot.fields);
    const statusRestored = restored.status === snapshot.status;
    const type = workflowLocked ? 'PARTIAL_ROLLBACK_WORKFLOW_LOCKED' : 'ROLLED_BACK';
    const rollback = {
      at: clock(),
      by: actorRef(actor),
      fieldsByteExact,
      statusRestored,
      restoredHash: hashOf(pick(restored.fields, fieldNames)),
      snapshotFieldsHash: hashOf(snapshot.fields),
      driftedFields,
      workflowLocked,
    };
    const entry = await ledger.append({ type, actor: actorRef(actor), subject: proposal.issueKey, detail: { proposalId, ...rollback } });
    const status = workflowLocked ? 'PARTIALLY_ROLLED_BACK' : 'ROLLED_BACK';
    await store.set(proposalKey(proposalId), { ...proposal, status, rollback: { ...rollback, ledgerIndex: entry.index } });

    const lines = [
      workflowLocked ? '[ScopeLock] Partial rollback: fields restored, workflow kept the status.' : '[ScopeLock] Change rolled back to the pre-approval snapshot.',
      `Rolled back by: ${formatHumanAttribution(actor)}`,
      `Proposal: ${proposalId}`,
      `Fields restored byte-exact: ${fieldsByteExact ? 'yes' : 'no'}`,
      workflowLocked ? workflowLocked.explanation : `Status restored: ${statusRestored ? 'yes' : 'no'}`,
      `Audit ledger entry #${entry.index}, sha256 ${entry.entryHash}`,
    ];
    await jira.addComment(proposal.issueKey, lines.join('\n'), { actor: actor.accountId });
    return { status, proposalId, ledgerIndex: entry.index, ...rollback };
  }

  async function listProposals({ projectKey = null, issueKey = null, status = null } = {}) {
    const rows = await store.list('proposal:');
    return rows
      .map((r) => r.value)
      .filter((p) => (!projectKey || p.projectKey === String(projectKey).toUpperCase()) && (!issueKey || p.issueKey === issueKey) && (!status || p.status === status))
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  }

  async function listPendingProposals({ projectKey = null } = {}) {
    const pending = await listProposals({ projectKey, status: 'PENDING_APPROVAL' });
    return pending.map((p) => ({
      proposalId: p.id,
      issueKey: p.issueKey,
      lane: p.lane,
      createdAt: p.createdAt,
      proposer: p.proposer,
      diff: p.changes,
      rationale: p.rationale,
      untrustedTextFlags: p.untrustedTextMarkers.length,
    }));
  }

  async function getIssueGuardState(issueKey) {
    const policy = await getPolicy();
    const key = parseIssueKeys(issueKey)[0];
    if (!key) return { status: 'INVALID_INPUT' };
    if (!policy.allowedProjects.includes(projectOf(key))) {
      return { status: 'OUT_OF_SCOPE', issueKey: key, detail: `Project ${projectOf(key)} is not governed by ScopeLock` };
    }
    const issue = await jira.getIssue(key);
    if (!issue) return { status: 'NOT_FOUND', issueKey: key };
    const transitions = await jira.getTransitions(key);
    const doneTarget = transitions.find((t) => t.to.statusCategory === 'done');
    const readiness = evaluateReleaseGate(policy, issue, doneTarget ? { name: doneTarget.to.name, statusCategory: 'done' } : { name: issue.status, statusCategory: issue.statusCategory });
    const proposals = await listProposals({ issueKey: key });
    const entries = (await ledger.recent(500)).filter((e) => e.subject === key).slice(-10);
    const chain = await ledger.verifyAuditChain();
    return {
      status: 'OK',
      projectKey: issue.projectKey,
      issue: { key, status: issue.status, statusCategory: issue.statusCategory, summary: issue.fields.summary },
      readiness,
      proposals,
      receipts: entries,
      chain,
    };
  }

  async function getHubState() {
    const [policy, proposals, chain, exportedChain] = await Promise.all([getPolicy(), listProposals(), ledger.verifyAuditChain(), ledger.exportChain()]);
    const counts = {};
    for (const p of proposals) counts[p.status] = (counts[p.status] || 0) + 1;
    const recent = exportedChain.entries.slice(-25);
    return { policy, proposals, counts, chain, recentLedger: recent, exportedChain };
  }

  return {
    getPolicy,
    savePolicy,
    checkWritePolicy,
    proposeIssueChange,
    approveProposal,
    rejectProposal,
    rollbackProposal,
    listPendingProposals,
    listProposals,
    getIssueGuardState,
    getHubState,
    verifyAuditChain: () => ledger.verifyAuditChain(),
  };
}

module.exports = { createGovernance, parseIssueKeys, validateFieldValues, POLICY_KEY };
