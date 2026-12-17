'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { seedDemoRelease, chooseType } = require('../src/core/demo-seed');
const { createResolvers } = require('../src/handlers/resolvers');
const { makeEnv, HUMAN, AGENT } = require('./helpers');

test('seeds issues, links and policy in the project from context', async () => {
  const env = makeEnv();
  const resolvers = createResolvers(() => env);
  const r = await resolvers.seedDemoRelease({ payload: {}, context: { accountId: 'acc-lead', extension: { project: { key: 'OPS' } } } });
  assert.equal(r.status, 'SEEDED');
  assert.equal(r.projectKey, 'OPS');
  assert.equal(Object.keys(r.issues).length, 7);
  assert.ok(Object.values(r.issues).every((k) => k.startsWith('OPS-')));
  const policy = await env.governance.getPolicy();
  assert.deepEqual(policy.allowedProjects, ['OPS']);
  const checkout = await env.jira.getIssue(r.issues.checkout);
  assert.ok(checkout.links.some((l) => l.direction === 'inward' && l.type === 'Blocks' && l.key === r.issues.gatewayBug));
});

test('every demo story expectation holds', async () => {
  const env = makeEnv();
  const r = await seedDemoRelease({ ...env, projectKey: 'DEMO', actor: HUMAN });
  for (const step of r.story) {
    const target = step.expect === 'BLOCKED_RELEASE_GATE' ? { targetStatus: 'Done' } : { fields: { priority: 'High' } };
    const out = await env.governance.proposeIssueChange({ issueKey: step.issueKey, ...target, actor: AGENT });
    assert.equal(out.status, step.expect, `${step.issueKey}: ${step.why}`);
  }
});

test('seeding twice is idempotent unless forced', async () => {
  const env = makeEnv();
  await seedDemoRelease({ ...env, projectKey: 'DEMO', actor: HUMAN });
  const again = await seedDemoRelease({ ...env, projectKey: 'DEMO', actor: HUMAN });
  assert.equal(again.status, 'ALREADY_SEEDED');
  assert.equal((await env.jira.getIssue('DEMO-8')), null);
});

test('uses createmeta issue types instead of assuming Story and Bug', async () => {
  const env = makeEnv();
  env.jira.testing.setIssueTypes('KAN', [
    { id: '1', name: 'Epic', subtask: false },
    { id: '2', name: 'Aufgabe', subtask: false },
    { id: '3', name: 'Sub-task', subtask: true },
  ]);
  const r = await seedDemoRelease({ ...env, projectKey: 'KAN', actor: HUMAN });
  assert.equal(r.status, 'SEEDED');
  assert.deepEqual(r.issueTypes, ['Aufgabe']);
});

test('chooseType prefers untranslatedName and skips localized Epics', () => {
  const localized = [
    { id: '10000', name: '에픽', untranslatedName: 'Epic', subtask: false, hierarchyLevel: 1 },
    { id: '10002', name: '작업', untranslatedName: 'Task', subtask: false, hierarchyLevel: 0 },
    { id: '10005', name: '버그', untranslatedName: 'Bug', subtask: false, hierarchyLevel: 0 },
    { id: '10022', name: '스토리', untranslatedName: 'Story', subtask: false, hierarchyLevel: 0 },
  ];
  assert.equal(chooseType(localized, 'feature').id, '10022');
  assert.equal(chooseType(localized, 'bug').id, '10005');
  const noUntranslated = [
    { id: '1', name: '에픽', subtask: false, hierarchyLevel: 1 },
    { id: '2', name: '작업', subtask: false, hierarchyLevel: 0 },
  ];
  assert.equal(chooseType(noUntranslated, 'feature').id, '2');
});

test('refuses without a project or a human', async () => {
  const env = makeEnv();
  assert.equal((await seedDemoRelease({ ...env, projectKey: null, actor: HUMAN })).status, 'INVALID_PROJECT');
  await assert.rejects(() => seedDemoRelease({ ...env, projectKey: 'DEMO', actor: AGENT }));
  assert.equal(chooseType([], 'bug'), null);
});
