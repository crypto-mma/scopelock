import React from 'react';
import { Box, Icon, Inline, Lozenge, Stack, Text, xcss } from '@forge/react';

// Shared v4 UI Kit helpers and components for ScopeLock Hub and Guard.

const FIELD_LABELS = {
  summary: 'Summary',
  priority: 'Priority',
  assignee: 'Assignee',
  labels: 'Labels',
  fixVersions: 'Fix version',
  duedate: 'Due date',
};

const LEDGER_STATUS = {
  ALLOWED: { color: 'color.text.success', label: 'Allowed', appearance: 'success' },
  APPROVED_APPLIED: { color: 'color.text.success', label: 'Applied', appearance: 'success' },
  APPLIED: { color: 'color.text.success', label: 'Applied', appearance: 'success' },
  STAGED: { color: 'color.text.warning', label: 'Waiting', appearance: 'moved' },
  PENDING_APPROVAL: { color: 'color.text.warning', label: 'Waiting', appearance: 'moved' },
  ROLLED_BACK: { color: 'color.text.warning', label: 'Undone', appearance: 'moved' },
  PARTIALLY_ROLLED_BACK: { color: 'color.text.warning', label: 'Partial undo', appearance: 'moved' },
  PARTIAL_ROLLBACK_WORKFLOW_LOCKED: { color: 'color.text.warning', label: 'Partial undo', appearance: 'moved' },
  DENIED_OUT_OF_SCOPE: { color: 'color.text.danger', label: 'Blocked', appearance: 'removed' },
  BLOCKED_RELEASE_GATE: { color: 'color.text.danger', label: 'Blocked', appearance: 'removed' },
  BLOCKED_AT_APPROVAL: { color: 'color.text.danger', label: 'Blocked', appearance: 'removed' },
  DENIED_AT_APPROVAL: { color: 'color.text.danger', label: 'Blocked', appearance: 'removed' },
  REJECTED: { color: 'color.text.subtle', label: 'Rejected', appearance: 'removed' },
  STALE: { color: 'color.text.danger', label: 'Out of date', appearance: 'removed' },
  APPLY_FAILED: { color: 'color.text.danger', label: 'Failed', appearance: 'removed' },
  POLICY_UPDATED: { color: 'color.text.subtle', label: 'Rules', appearance: 'default' },
  DEMO_SEEDED: { color: 'color.text.subtle', label: 'Demo', appearance: 'default' },
};

export const statusInfo = (status) =>
  LEDGER_STATUS[status] || {
    color: 'color.text.subtle',
    label: String(status || '').replace(/_/g, ' '),
    appearance: 'default',
  };

// Used only inside the Audit Ledger Modal table.
export const StatusBadge = ({ status }) => {
  const { appearance, label } = statusInfo(status);
  return <Lozenge appearance={appearance}>{label}</Lozenge>;
};

export const shortHash = (hash) => (hash ? `${hash.slice(0, 8)}...${hash.slice(-4)}` : '');
export const utc = (iso) => (iso ? `${iso.replace('T', ' ').slice(0, 19)} UTC` : '');
export const shortTime = (iso) => (iso && iso.length >= 16 ? iso.slice(11, 16) : '');

export const formatValue = (value) => {
  if (value === null || value === undefined || value === '') return 'None';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'None';
  return String(value);
};

export const formatProjectList = (projects) => {
  const list = Array.isArray(projects) ? projects.filter(Boolean) : [];
  if (list.length === 0) return 'no projects';
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
};

// Forge shared actions do not expose a verifiable runtime field distinguishing
// Rovo from external MCP clients, so unlabelled agent actors unify to "AI agent".
export const formatAgent = (actor) => {
  if (!actor || actor.kind !== 'agent') return { name: 'Jira user', suffix: '' };
  const explicitName = actor.displayName || actor.name || '';
  if (explicitName) return { name: explicitName, suffix: '' };
  return { name: 'AI agent', suffix: '' };
};

export const formatHuman = (actor) => {
  if (actor && (actor.displayName || actor.name)) return actor.displayName || actor.name;
  return 'A reviewer';
};

export const proposalActionPhrase = (proposal) => {
  if (proposal && proposal.changes && proposal.changes.transition && proposal.changes.transition.toStatus) {
    return `wants to move this issue to ${proposal.changes.transition.toStatus}`;
  }
  return 'wants to update this issue';
};

export const proposalChangeNoun = (proposal) => {
  const changes = proposal && proposal.changes;
  if (!changes) return 'change';
  if (changes.transition && changes.transition.toStatus) return `move to ${changes.transition.toStatus}`;
  const fields = Object.keys(changes.after || {});
  if (fields.length === 1) return `change to ${(FIELD_LABELS[fields[0]] || fields[0]).toLowerCase()}`;
  return 'change';
};

const labelColumn = xcss({ width: '120px' });

// Shared borderless diff rows used by both Hub and Guard.
// Every previous value (including None) renders with Text as="strike".
export const ChangeRows = ({ changes }) => {
  const rows = [];
  if (changes && changes.transition) {
    rows.push({
      key: 'status',
      label: 'Status',
      before: formatValue(changes.transition.fromStatus),
      after: formatValue(changes.transition.toStatus),
    });
  }
  const afterMap = (changes && changes.after) || {};
  const beforeMap = (changes && changes.before) || {};
  for (const field of Object.keys(afterMap)) {
    rows.push({
      key: field,
      label: FIELD_LABELS[field] || field,
      before: formatValue(beforeMap[field]),
      after: formatValue(afterMap[field]),
    });
  }

  return (
    <Stack space="space.100">
      {rows.map((row) => (
        <Inline key={row.key} space="space.150" alignBlock="center" shouldWrap rowSpace="space.050">
          <Box xcss={labelColumn}>
            <Text color="color.text.subtlest">{row.label}</Text>
          </Box>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text as="strike" color="color.text.subtle">
              {row.before}
            </Text>
            <Icon glyph="arrow-right" size="small" label="changes to" color="color.icon.subtle" />
            <Text weight="semibold">{row.after}</Text>
          </Inline>
        </Inline>
      ))}
    </Stack>
  );
};

// Three deterministic checks captured when the proposal was staged.
export const checkList = (proposal) => {
  const c = proposal.checks || {};
  const blockers = c.openBlockers || 0;
  return [
    {
      ok: c.scope === 'PASS',
      text: `In allowed project (${proposal.projectKey})`,
      short: 'in allowed project',
      fail: `project ${proposal.projectKey} outside allowed list`,
    },
    {
      ok: blockers === 0,
      text: blockers === 0 ? 'No open blockers' : `${blockers} open blocker${blockers === 1 ? '' : 's'}`,
      short: 'no open blockers',
      fail: `${blockers} open blocker${blockers === 1 ? '' : 's'}`,
    },
    {
      ok: Boolean(c.acceptanceCriteria),
      text: c.acceptanceCriteria ? 'Acceptance criteria present' : 'Acceptance criteria missing',
      short: 'acceptance criteria present',
      fail: 'acceptance criteria missing',
    },
  ];
};

export const summarizeChecks = (proposal) => {
  const items = checkList(proposal);
  const passed = items.filter((item) => item.ok).length;
  const failed = items.filter((item) => !item.ok);
  const total = items.length;
  const allPassed = failed.length === 0;
  const summary = allPassed
    ? `${passed} of ${total} checks passed`
    : `${failed.length} check${failed.length === 1 ? '' : 's'} failed: ${failed.map((f) => f.fail).join(', ')}`;
  const panelSummary = allPassed ? `${passed} of ${total} checks passed: ${items.map((i) => i.short).join(', ')}` : summary;
  return { items, passed, total, failed, allPassed, summary, panelSummary };
};

export const formatNotice = (name, result, issueKey = '') => {
  const r = result || {};
  const status = r.status || 'ERROR';
  const key = issueKey || r.issueKey || 'this issue';

  if (name === 'approveProposal') {
    if (status === 'APPLIED') return { ok: true, text: `Applied to ${key} as you.` };
    if (status === 'STALE') {
      return {
        ok: false,
        title: 'Proposal is out of date',
        text: r.detail || 'This issue changed after the agent proposed. Ask the agent to propose again.',
      };
    }
    if (status === 'CONFLICT') {
      return { ok: false, title: 'Already decided', text: r.detail || 'Someone already acted on this change.' };
    }
    if (status === 'BLOCKED_AT_APPROVAL') {
      return { ok: false, title: 'Blocked by release checks', text: `Release checks failed: ${(r.blockers || []).join(', ')}.` };
    }
    if (status === 'DENIED_AT_APPROVAL' || status === 'DENIED_OUT_OF_SCOPE') {
      return { ok: false, title: 'Blocked by ScopeLock rules', text: r.detail || 'Current rules do not allow this change.' };
    }
    return { ok: false, title: 'Could not apply change', text: r.error || r.message || r.detail || 'Jira did not accept the change.' };
  }

  if (name === 'rejectProposal') {
    if (status === 'REJECTED') return { ok: true, text: 'Rejected. Nothing changed in Jira.' };
    return { ok: false, title: 'Could not reject change', text: r.detail || r.message || 'Unable to reject this proposal.' };
  }

  if (name === 'rollbackProposal') {
    if (status === 'ROLLED_BACK') return { ok: true, text: `Undone. ${key} is back to its saved snapshot.` };
    if (status === 'PARTIALLY_ROLLED_BACK') {
      return {
        ok: true,
        text: `Fields restored on ${key}. ${(r.workflowLocked && r.workflowLocked.explanation) || 'Status was kept by the Jira workflow.'}`,
      };
    }
    return { ok: false, title: 'Could not undo change', text: r.detail || r.message || 'Unable to restore snapshot.' };
  }

  if (name === 'savePolicy') {
    if (status === 'SAVED') return { ok: true, text: 'Rules saved.' };
    return { ok: false, title: 'Could not save rules', text: r.message || 'Check your rule settings and try again.' };
  }

  if (name === 'seedDemoRelease') {
    if (status === 'SEEDED') return { ok: true, text: `Loaded demo issues in ${r.projectKey}.` };
    if (status === 'ALREADY_SEEDED') return { ok: true, text: `Demo issues are already loaded in ${r.projectKey}.` };
    return { ok: false, title: 'Could not load demo', text: r.detail || r.message || 'Open ScopeLock Hub from a Jira project first.' };
  }

  if (name === 'verifyChain') {
    const verdict = r.verdict || {};
    if (verdict.valid) {
      return { ok: true, text: `Chain verified: ${verdict.length} of ${verdict.length} receipts match.` };
    }
    return {
      ok: false,
      title: `Audit entry #${verdict.tamperedIndex} does not match`,
      text: `${verdict.reason || 'Hash mismatch'}. Expected ${verdict.expectedHash}, found ${verdict.actualHash}.`,
    };
  }

  if (['ERROR', 'CONFLICT', 'STALE', 'APPLY_FAILED'].includes(status)) {
    return { ok: false, title: 'Action could not complete', text: r.detail || r.message || 'Please try again.' };
  }
  return { ok: true, text: r.detail || r.message || 'Done.' };
};

export const focusCard = xcss({
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius.200',
  padding: 'space.200',
  '@media (min-width: 48rem)': {
    padding: 'space.300',
  },
});

export const cardDivider = xcss({
  borderBlockStartWidth: 'border.width',
  borderTopStyle: 'solid',
  borderColor: 'color.border',
});

export const listRow = xcss({
  paddingBlock: 'space.200',
  borderBlockEndWidth: 'border.width',
  borderBottomStyle: 'solid',
  borderColor: 'color.border',
});
