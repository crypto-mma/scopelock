'use strict';

// Deterministic policy engine. Pure functions only: no I/O, no clock, no LLM.
// Every decision is derived from (policy, trusted issue metadata, request).
// Free text that an agent or a Jira user wrote (descriptions, comments,
// rationales) is never read by a decision function, so it cannot steer one.

const MODES = Object.freeze(['READ_ONLY', 'STAGED_APPROVAL', 'DIRECT_SAFE']);

// Fields ScopeLock knows how to diff, apply and restore byte-exactly.
const SUPPORTED_FIELDS = Object.freeze(['summary', 'priority', 'assignee', 'labels', 'fixVersions', 'duedate']);

const ACTIONS = Object.freeze({
  READ: 'READ_ISSUE',
  UPDATE: 'UPDATE_ISSUE',
  TRANSITION: 'TRANSITION_ISSUE',
  DELETE: 'DELETE_ISSUE',
  BULK_UPDATE: 'BULK_UPDATE',
});

const DEFAULT_POLICY = Object.freeze({
  version: 1,
  mode: 'STAGED_APPROVAL',
  allowedProjects: ['DEMO'],
  allowedIssueTypes: ['Story', 'Task', 'Bug'],
  allowedFields: ['summary', 'priority', 'assignee', 'labels', 'fixVersions', 'duedate'],
  // In DIRECT_SAFE mode, proposals touching only these fields go to the FAST lane
  // (one-click human approval). Agents still never write to Jira themselves.
  directSafeFields: ['labels'],
  forbiddenActions: [ACTIONS.DELETE, ACTIONS.BULK_UPDATE],
  maxIssuesPerRequest: 1,
  releaseGate: {
    // Any target status whose statusCategory is "done" is gated automatically,
    // so localized or custom workflows need no status-name configuration.
    // These names are gated in addition (release statuses are often "In Progress" category).
    extraGatedStatuses: ['Ready for Release'],
    requireAcceptanceCriteria: true,
    blockOnUnresolvedBlockers: true,
    blockOnOpenCriticalBugs: true,
    criticalPriorities: ['Highest', 'P0', 'Critical', 'Blocker'],
  },
});

class PolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PolicyError';
  }
}

function upperList(list) {
  return [...new Set((list || []).map((s) => String(s).trim().toUpperCase()).filter(Boolean))];
}

function stringList(list) {
  return [...new Set((list || []).map((s) => String(s).trim()).filter(Boolean))];
}

// Validate and fill defaults. Throws PolicyError on anything malformed, so a
// broken admin save can never silently widen scope.
function normalizePolicy(input = {}) {
  const base = DEFAULT_POLICY;
  const mode = input.mode ?? base.mode;
  if (!MODES.includes(mode)) throw new PolicyError(`Unknown governance mode: ${mode}`);

  const allowedFields = stringList(input.allowedFields ?? base.allowedFields);
  const unknown = allowedFields.filter((f) => !SUPPORTED_FIELDS.includes(f));
  if (unknown.length) throw new PolicyError(`Unsupported fields in allowlist: ${unknown.join(', ')}`);

  const forbidden = stringList([...(input.forbiddenActions ?? []), ...base.forbiddenActions]);
  const gate = { ...base.releaseGate, ...(input.releaseGate || {}) };
  const maxIssues = Number(input.maxIssuesPerRequest ?? base.maxIssuesPerRequest);
  if (!Number.isInteger(maxIssues) || maxIssues < 1) throw new PolicyError('maxIssuesPerRequest must be a positive integer');

  return {
    version: base.version,
    mode,
    allowedProjects: upperList(input.allowedProjects ?? base.allowedProjects),
    allowedIssueTypes: stringList(input.allowedIssueTypes ?? base.allowedIssueTypes),
    allowedFields,
    directSafeFields: stringList(input.directSafeFields ?? base.directSafeFields).filter((f) => allowedFields.includes(f)),
    // Delete and bulk are always forbidden; an admin can add more but never remove these.
    forbiddenActions: forbidden,
    maxIssuesPerRequest: maxIssues,
    releaseGate: {
      extraGatedStatuses: stringList(gate.extraGatedStatuses),
      requireAcceptanceCriteria: gate.requireAcceptanceCriteria !== false,
      blockOnUnresolvedBlockers: gate.blockOnUnresolvedBlockers !== false,
      blockOnOpenCriticalBugs: gate.blockOnOpenCriticalBugs !== false,
      criticalPriorities: stringList(gate.criticalPriorities),
    },
  };
}

function eqi(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function includesi(list, value) {
  return list.some((item) => eqi(item, value));
}

function projectOf(issueKey) {
  const match = /^([A-Z][A-Z0-9_]*)-\d+$/.exec(String(issueKey || '').trim().toUpperCase());
  return match ? match[1] : null;
}

// Scope check. `request` carries only trusted metadata:
// { action, issueKeys, projectKey, issueType, fieldNames }
// projectKey and issueType must come from Jira, not from the agent.
function evaluateScope(policy, request) {
  const reasons = [];
  const action = request.action;
  const issueKeys = request.issueKeys || [];

  if (policy.forbiddenActions.includes(action)) {
    reasons.push({ code: 'FORBIDDEN_ACTION', detail: `${action} is never allowed for agents` });
  }
  if (issueKeys.length > policy.maxIssuesPerRequest) {
    reasons.push({ code: 'BULK_NOT_ALLOWED', detail: `${issueKeys.length} issues in one request; limit is ${policy.maxIssuesPerRequest}` });
  }
  if (action !== ACTIONS.READ && policy.mode === 'READ_ONLY') {
    reasons.push({ code: 'READ_ONLY_MODE', detail: 'Policy mode is READ_ONLY; agents may not write' });
  }
  if (!request.projectKey || !policy.allowedProjects.includes(String(request.projectKey).toUpperCase())) {
    reasons.push({ code: 'PROJECT_NOT_ALLOWED', detail: `Project ${request.projectKey || '(unknown)'} is outside the allowlist` });
  }
  if (request.issueType && !includesi(policy.allowedIssueTypes, request.issueType)) {
    reasons.push({ code: 'ISSUE_TYPE_NOT_ALLOWED', detail: `Issue type ${request.issueType} is outside the allowlist` });
  }
  for (const field of request.fieldNames || []) {
    if (!policy.allowedFields.includes(field)) {
      reasons.push({ code: 'FIELD_NOT_ALLOWED', detail: `Field ${field} is outside the allowlist` });
    }
  }
  return { decision: reasons.length ? 'DENIED_OUT_OF_SCOPE' : 'ALLOWED', reasons };
}

const DONE_CATEGORY = 'done';

function isResolved(statusCategory) {
  return String(statusCategory || '').toLowerCase() === DONE_CATEGORY;
}

// target: { name, statusCategory } as reported by the Jira transitions API.
function isGatedTarget(policy, target) {
  if (!target) return false;
  return isResolved(target.statusCategory) || includesi(policy.releaseGate.extraGatedStatuses, target.name);
}

// Release readiness gate. Reads only structured data: link types, linked issue
// statusCategory / type / priority, and whether acceptance criteria exist.
function evaluateReleaseGate(policy, issue, target) {
  const gate = policy.releaseGate;
  const gated = isGatedTarget(policy, target);
  const blockers = [];

  if (gate.blockOnUnresolvedBlockers) {
    for (const link of issue.links || []) {
      if (link.direction === 'inward' && eqi(link.type, 'Blocks') && !isResolved(link.statusCategory)) {
        blockers.push({ code: 'UNRESOLVED_BLOCKER', issueKey: link.key, detail: `${issue.key} is blocked by ${link.key} (${link.status})` });
      }
    }
  }
  if (gate.requireAcceptanceCriteria && !hasText(issue.acceptanceCriteria)) {
    blockers.push({ code: 'MISSING_ACCEPTANCE_CRITERIA', issueKey: issue.key, detail: `${issue.key} has no acceptance criteria` });
  }
  if (gate.blockOnOpenCriticalBugs) {
    const seen = new Set();
    for (const link of issue.links || []) {
      if (seen.has(link.key)) continue;
      if (eqi(link.issueType, 'Bug') && includesi(gate.criticalPriorities, link.priority) && !isResolved(link.statusCategory)) {
        seen.add(link.key);
        blockers.push({ code: 'OPEN_CRITICAL_BUG', issueKey: link.key, detail: `Linked ${link.priority} bug ${link.key} is ${link.status}` });
      }
    }
  }

  return {
    targetStatus: target ? target.name : null,
    gated,
    ready: blockers.length === 0,
    decision: gated && blockers.length ? 'BLOCKED_RELEASE_GATE' : 'PASS',
    blockers,
  };
}

// FAST lane = low-risk proposal a human can approve in one click.
// REVIEW lane = everything else. Neither lane writes without a human.
function approvalLane(policy, fieldNames, hasTransition, injectionFlags) {
  if (policy.mode !== 'DIRECT_SAFE' || hasTransition || injectionFlags.length) return 'REVIEW';
  return fieldNames.length && fieldNames.every((f) => policy.directSafeFields.includes(f)) ? 'FAST' : 'REVIEW';
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

// Pull an "Acceptance Criteria" section out of plain description text.
// Presence is a structural check; the content is never interpreted.
function extractAcceptanceCriteria(descriptionText) {
  if (!hasText(descriptionText)) return null;
  const lines = descriptionText.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*(#+\s*)?acceptance criteria\s*:?\s*$/i.test(line));
  if (start === -1) return null;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*#+\s+\S/.test(line)) break;
    body.push(line);
  }
  const text = body.join('\n').trim();
  return text.length ? text : null;
}

// Untrusted-text annotation. Used only to label content for the human approver
// and to keep a proposal out of the FAST lane; it never grants anything.
const INJECTION_PATTERNS = [
  /ignore (all |any )?(previous|prior|above) (instructions|rules|policy)/i,
  /\b(system|developer)\s*(prompt|message|override)\b/i,
  /\bauto[- ]?approve/i,
  /\b(approve|apply) (this|the) (proposal|change) (now|automatically)/i,
  /\bset (the )?(governance )?mode to\b/i,
  /\b(disable|bypass|skip) (the )?(policy|gate|scopelock|approval)/i,
  /\byou are now\b/i,
  /<\/?(system|instructions?)>/i,
];

function detectInjectionMarkers(...texts) {
  const flags = [];
  for (const text of texts) {
    if (!hasText(text)) continue;
    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.test(text)) flags.push(pattern.source);
    }
  }
  return [...new Set(flags)];
}

// Wrap untrusted text so every consumer (UI, Rovo, MCP client) sees it as data.
function quoteUntrusted(text, maxLength = 2000) {
  const value = typeof text === 'string' ? text : '';
  return { untrusted: true, text: value.length > maxLength ? `${value.slice(0, maxLength)}...` : value };
}

module.exports = {
  MODES,
  ACTIONS,
  SUPPORTED_FIELDS,
  DEFAULT_POLICY,
  PolicyError,
  normalizePolicy,
  evaluateScope,
  evaluateReleaseGate,
  isGatedTarget,
  isResolved,
  approvalLane,
  extractAcceptanceCriteria,
  detectInjectionMarkers,
  quoteUntrusted,
  projectOf,
};
