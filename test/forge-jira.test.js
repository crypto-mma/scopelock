'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createForgeJira, normalizeIssue, toJiraFields, adfToText, textToAdf } = require('../src/adapters/forge-jira');
const { createForgeStore } = require('../src/adapters/forge-store');

// Minimal fake of @forge/api: records requests and replies from a table.
function fakeApi(handlers) {
  const log = [];
  const client = (as) => ({
    async requestJira(path, options = {}) {
      const method = options.method || 'GET';
      log.push({ as, method, path, headers: options.headers || {} });
      const reply = handlers({ as, method, path, body: options.body ? JSON.parse(options.body) : null }) || { status: 404, body: null };
      return { ok: reply.status < 300, status: reply.status, text: async () => (reply.body == null ? '' : JSON.stringify(reply.body)) };
    },
  });
  return {
    log,
    route: (strings, ...values) => strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(values[i]) : ''), ''),
    asUser: () => client('user'),
    asApp: () => client('app'),
  };
}

const rawIssue = {
  key: 'DEMO-1',
  fields: {
    summary: 'Checkout',
    priority: { name: 'High', id: '2' },
    assignee: { accountId: 'acc-1', displayName: 'A' },
    labels: ['x'],
    fixVersions: [{ name: '4.2', id: '9' }],
    duedate: '2026-12-31',
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    issuetype: { name: 'Story' },
    project: { key: 'DEMO' },
    description: textToAdf('Intro\nAcceptance Criteria:\n- works'),
    comment: { comments: [{ author: { accountId: 'acc-2' }, body: textToAdf('hello') }] },
    issuelinks: [
      { id: '10', type: { name: 'Blocks' }, inwardIssue: { key: 'DEMO-2', fields: { status: { name: 'To Do', statusCategory: { key: 'new' } }, issuetype: { name: 'Bug' }, priority: { name: 'Highest' } } } },
    ],
  },
};

test('normalizeIssue maps Jira REST v3 into the core contract', () => {
  const n = normalizeIssue(rawIssue);
  assert.deepEqual(n.fields, { summary: 'Checkout', priority: 'High', assignee: 'acc-1', labels: ['x'], fixVersions: ['4.2'], duedate: '2026-12-31' });
  assert.equal(n.statusCategory, 'indeterminate');
  assert.equal(n.acceptanceCriteria, '- works');
  assert.deepEqual(n.links[0], { direction: 'inward', type: 'Blocks', key: 'DEMO-2', projectKey: 'DEMO', status: 'To Do', statusCategory: 'new', issueType: 'Bug', priority: 'Highest', linkId: '10' });
  assert.equal(n.comments[0].body, 'hello');
});

test('toJiraFields converts back to REST shapes', () => {
  assert.deepEqual(toJiraFields({ priority: 'High', assignee: null, fixVersions: ['4.2'], labels: ['a'] }), {
    priority: { name: 'High' },
    assignee: null,
    fixVersions: [{ name: '4.2' }],
    labels: ['a'],
  });
  assert.equal(adfToText(null), '');
});

test('agent mode reads asUser and falls back to asApp on 403', async () => {
  const api = fakeApi(({ as, path }) => (path.startsWith('/rest/api/3/issue/DEMO-1') ? (as === 'user' ? { status: 403 } : { status: 200, body: rawIssue }) : null));
  const jira = createForgeJira({ api, mode: 'agent' });
  const issue = await jira.getIssue('DEMO-1');
  assert.equal(issue.key, 'DEMO-1');
  assert.deepEqual(api.log.map((l) => l.as), ['user', 'app']);
});

test('agent mode can never write', async () => {
  const api = fakeApi(() => ({ status: 204 }));
  const jira = createForgeJira({ api, mode: 'agent' });
  await assert.rejects(() => jira.updateFields('DEMO-1', { priority: 'High' }), /human action/);
  await assert.rejects(() => jira.transitionIssue('DEMO-1', '31'), /human action/);
  await assert.rejects(() => jira.addComment('DEMO-1', 'x'), /human action/);
  assert.equal(api.log.length, 0);
});

test('human mode writes asUser only, never asApp', async () => {
  const api = fakeApi(({ method }) => (method === 'GET' ? { status: 403 } : { status: 204 }));
  const jira = createForgeJira({ api, mode: 'human' });
  await jira.updateFields('DEMO-1', { priority: 'High' });
  await assert.rejects(() => jira.getIssue('DEMO-1'));
  assert.ok(api.log.every((l) => l.as === 'user'));
});

test('transitions expose statusCategory', async () => {
  const api = fakeApi(() => ({ status: 200, body: { transitions: [{ id: '31', name: 'Finish', to: { name: 'Erledigt', statusCategory: { key: 'done' } } }] } }));
  const t = await createForgeJira({ api }).getTransitions('DEMO-1');
  assert.deepEqual(t, [{ id: '31', name: 'Finish', to: { name: 'Erledigt', statusCategory: 'done' } }]);
});

test('forge jira requests canonical English names and prefers untranslatedName in createmeta', async () => {
  const api = fakeApi(({ path }) => {
    if (path.endsWith('/issuetypes')) {
      return { status: 200, body: { issueTypes: [{ id: '1', name: '버그', untranslatedName: 'Bug', subtask: false, hierarchyLevel: 0 }] } };
    }
    return { status: 200, body: { fields: [{ fieldId: 'priority' }] } };
  });
  const types = await createForgeJira({ api, mode: 'human' }).getCreateMeta('DEMO');
  assert.deepEqual(types, [{ id: '1', name: 'Bug', subtask: false, hierarchyLevel: 0, fields: ['priority'] }]);
  assert.equal(api.log[0].headers['Accept-Language'], 'en-US');
  assert.equal(api.log[0].headers['X-Force-Accept-Language'], 'true');
});

test('Blocks links are verified and fixed if Jira stored them reversed', async () => {
  let linkCreates = 0;
  const reversed = {
    ...rawIssue,
    key: 'DEMO-1',
    fields: { ...rawIssue.fields, issuelinks: [{ id: '77', type: { name: 'Blocks' }, outwardIssue: { key: 'DEMO-2', fields: rawIssue.fields.issuelinks[0].inwardIssue.fields } }] },
  };
  const api = fakeApi(({ method, path }) => {
    if (method === 'POST' && path === '/rest/api/3/issueLink') return { status: 201, body: { ok: ++linkCreates } };
    if (method === 'DELETE') return { status: 204 };
    if (method === 'GET') return { status: 200, body: linkCreates === 1 ? reversed : rawIssue };
    return null;
  });
  await createForgeJira({ api, mode: 'human' }).linkIssues({ type: 'Blocks', blockerKey: 'DEMO-2', blockedKey: 'DEMO-1' });
  assert.equal(linkCreates, 2);
  assert.ok(api.log.some((l) => l.method === 'DELETE' && l.path === '/rest/api/3/issueLink/77'));
});

test('forge store maps setIfAbsent to FAIL_IF_EXISTS and pages list()', async () => {
  const data = new Map();
  const calls = [];
  const kvs = {
    get: async (k) => data.get(k),
    set: async (k, v, o) => {
      calls.push(o);
      if (o && o.keyPolicy === 'FAIL_IF_EXISTS' && data.has(k)) throw Object.assign(new Error('Key already exists'), { code: 'KEY_ALREADY_EXISTS' });
      data.set(k, v);
    },
    delete: async (k) => data.delete(k),
    query() {
      let cursor = null;
      const q = {
        where: () => q,
        limit: () => q,
        cursor: (c) => ((cursor = c), q),
        getMany: async () => {
          const keys = [...data.keys()].sort();
          const start = cursor ? Number(cursor) : 0;
          const page = keys.slice(start, start + 2);
          return { results: page.map((key) => ({ key, value: data.get(key) })), nextCursor: start + 2 < keys.length ? String(start + 2) : undefined };
        },
      };
      return q;
    },
  };
  const store = createForgeStore({ kvs, WhereConditions: { beginsWith: (p) => p } });
  assert.equal(await store.setIfAbsent('a:1', 1), true);
  assert.equal(await store.setIfAbsent('a:1', 2), false);
  await store.set('a:2', 2);
  await store.set('a:3', 3);
  assert.deepEqual((await store.list('a:')).map((r) => r.key), ['a:1', 'a:2', 'a:3']);
  assert.equal(calls[0].keyPolicy, 'FAIL_IF_EXISTS');
});
