'use strict';

const { createMemoryStore } = require('../src/adapters/memory-store');
const { createMemoryJira } = require('../src/adapters/memory-jira');
const { buildDeps } = require('../src/deps');
const { seedDemoRelease } = require('../src/core/demo-seed');

const HUMAN = Object.freeze({ kind: 'human', accountId: 'acc-approver', channel: 'jira-ui' });
const AGENT = Object.freeze({ kind: 'agent', accountId: 'acc-approver', channel: 'agent-action' });

// Deterministic environment: fixed clock, sequential ids, in-memory Jira and KVS.
function makeEnv({ lockedTransitions = [], statuses } = {}) {
  const store = createMemoryStore();
  const jira = createMemoryJira({ lockedTransitions, ...(statuses ? { statuses } : {}) });
  let tick = 0;
  const clock = () => new Date(Date.UTC(2026, 11, 16, 0, 0, tick++)).toISOString();
  let seq = 0;
  const idGen = () => `p-${String(++seq).padStart(4, '0')}`;
  return { ...buildDeps({ store, jira, clock, idGen }), clock };
}

async function seededEnv(options) {
  const env = makeEnv(options);
  const seed = await seedDemoRelease({ ...env, projectKey: 'DEMO', actor: HUMAN });
  const ops = await env.jira.createIssue({ projectKey: 'OPS', issueTypeId: '10002', fields: { summary: 'Rotate production credentials runbook' } });
  const epic = await env.jira.createIssue({ projectKey: 'DEMO', issueTypeId: '10004', fields: { summary: 'Payments epic' } });
  return { ...env, seed, k: { ...seed.issues, ops: ops.key, epic: epic.key } };
}

module.exports = { makeEnv, seededEnv, HUMAN, AGENT };
