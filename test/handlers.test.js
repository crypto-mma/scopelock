'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createActionHandlers, ACTION_KEYS } = require('../src/handlers/actions');
const { createResolvers, RESOLVER_KEYS } = require('../src/handlers/resolvers');
const { seededEnv } = require('./helpers');

const ctx = { accountId: 'acc-approver' };

test('exactly 4 shared actions and 8 resolvers are exported', async () => {
  const env = await seededEnv();
  assert.deepEqual(Object.keys(createActionHandlers(() => env)), ACTION_KEYS);
  assert.equal(ACTION_KEYS.length, 4);
  assert.deepEqual(Object.keys(createResolvers(() => env)), RESOLVER_KEYS);
});

test('actions take identity from context, never from the payload', async () => {
  const env = await seededEnv();
  const actions = createActionHandlers(() => env);
  const r = await actions.propose_issue_change({ issueKey: env.k.darkMode, fieldsJson: '{"priority":"High"}', actor: 'someone-else', accountId: 'spoofed' }, ctx);
  assert.equal(r.status, 'PENDING_APPROVAL');
  const [pending] = (await actions.list_pending_proposals({}, ctx)).proposals;
  assert.deepEqual(pending.proposer, { kind: 'agent', accountId: 'acc-approver', channel: 'agent-action' });
});

test('actions only stage: Jira is unchanged after propose', async () => {
  const env = await seededEnv();
  const actions = createActionHandlers(() => env);
  env.jira.testing.resetCalls();
  await actions.propose_issue_change({ issueKey: env.k.darkMode, fieldsJson: '{"priority":"High"}', targetStatus: 'Done' }, ctx);
  for (const write of ['updateFields', 'transitionIssue', 'addComment', 'createIssue', 'linkIssues']) assert.equal(env.jira.testing.calls(write), 0, write);
});

test('check_write_policy and verify_audit_chain return structured results', async () => {
  const env = await seededEnv();
  const actions = createActionHandlers(() => env);
  const check = await actions.check_write_policy({ issueKey: env.k.checkout, targetStatus: 'Done' }, ctx);
  assert.equal(check.status, 'BLOCKED_RELEASE_GATE');
  const chain = await actions.verify_audit_chain({ limit: 3 }, ctx);
  assert.equal(chain.status, 'VALID');
  assert.equal(chain.recent.length, 3);
});

test('bad fieldsJson is reported, not thrown', async () => {
  const env = await seededEnv();
  const actions = createActionHandlers(() => env);
  assert.equal((await actions.propose_issue_change({ issueKey: env.k.darkMode, fieldsJson: '{oops' }, ctx)).status, 'INVALID_INPUT');
  assert.equal((await actions.propose_issue_change({ issueKey: env.k.darkMode, fieldsJson: '[1]' }, ctx)).status, 'INVALID_INPUT');
});

test('unexpected errors come back as ERROR objects', async () => {
  const actions = createActionHandlers(() => {
    throw new Error('storage down');
  });
  const r = await actions.verify_audit_chain({}, ctx);
  assert.equal(r.status, 'ERROR');
  assert.match(r.message, /storage down/);
});

test('resolvers approve and roll back as the signed-in human', async () => {
  const env = await seededEnv();
  const actions = createActionHandlers(() => env);
  const resolvers = createResolvers(() => env, { appId: 'abc-123' });
  const staged = await actions.propose_issue_change({ issueKey: env.k.darkMode, fieldsJson: '{"priority":"High"}' }, ctx);
  const req = (payload) => ({ payload, context: { accountId: 'acc-lead', extension: { project: { key: 'DEMO' } } } });
  assert.equal((await resolvers.approveProposal(req({ proposalId: staged.proposalId }))).status, 'APPLIED');
  assert.equal((await resolvers.rollbackProposal(req({ proposalId: staged.proposalId }))).status, 'ROLLED_BACK');
  const hub = await resolvers.getHubState(req({}));
  assert.equal(hub.mcp.endpoint, 'https://mcp.atlassian.com/forge/abc-123');
  assert.equal(hub.mcp.enablement.length, 4);
  assert.equal((await resolvers.verifyChain(req({}))).verdict.valid, true);
});

test('resolvers without a signed-in account cannot approve', async () => {
  const env = await seededEnv();
  const actions = createActionHandlers(() => env);
  const resolvers = createResolvers(() => env);
  const staged = await actions.propose_issue_change({ issueKey: env.k.darkMode, fieldsJson: '{"priority":"High"}' }, ctx);
  const r = await resolvers.approveProposal({ payload: { proposalId: staged.proposalId }, context: {} });
  assert.equal(r.status, 'DENIED_OUT_OF_SCOPE');
});

test('issue panel resolver reads the issue key from the extension context', async () => {
  const env = await seededEnv();
  const resolvers = createResolvers(() => env);
  const r = await resolvers.getIssueGuardState({ payload: { issueKey: env.k.ops }, context: { accountId: 'a', extension: { issue: { key: env.k.checkout } } } });
  assert.equal(r.issue.key, env.k.checkout);
});

test('human actor preserves displayName when supplied by context and falls back cleanly without extra scopes', async () => {
  const env = await seededEnv();
  const actions = createActionHandlers(() => env);
  const resolvers = createResolvers(() => env);
  const staged = await actions.propose_issue_change({ issueKey: env.k.darkMode, fieldsJson: '{"priority":"High"}' }, ctx);

  const reqWithName = {
    payload: { proposalId: staged.proposalId },
    context: { accountId: 'acc-lead', displayName: 'Elena Park', extension: { project: { key: 'DEMO' } } },
  };
  const applied = await resolvers.approveProposal(reqWithName);
  assert.equal(applied.status, 'APPLIED');
  const issueAfter = env.jira.testing.snapshot(env.k.darkMode);
  assert.match(issueAfter.comments.at(-1).body, /Approved by: Elena Park \(account acc-lead\)/);
  assert.match(issueAfter.comments.at(-1).body, /\(agent-action\)/);

  const hub = await resolvers.getHubState({ payload: {}, context: { accountId: 'acc-lead', extension: { project: { key: 'DEMO' } } } });
  const appliedEntry = hub.exportedChain.entries.find((e) => e.type === 'APPROVED_APPLIED');
  assert.equal(appliedEntry.actor.displayName, 'Elena Park');
  assert.equal(hub.mcp.endpoint, 'https://mcp.atlassian.com/forge/a9faa44d-625d-4b69-9357-53931bc7ad50');
});
