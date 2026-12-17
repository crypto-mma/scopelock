'use strict';

const { extractAcceptanceCriteria } = require('../core/policy');

// Forge Jira adapter (REST API v3). Same normalized contract as memory-jira.js.
//
// mode 'agent': used by Rovo / MCP actions. Read-only. Reads try asUser() first
//   and fall back to asApp() when the user context is unavailable (external MCP
//   clients). The governance engine checks the project allowlist BEFORE any read,
//   so the asApp fallback is never used for an out-of-scope project.
// mode 'human': used by Jira UI resolvers. Reads and writes run asUser(), so Jira
//   history attributes every applied change to the human approver.

const ISSUE_FIELDS = 'summary,priority,assignee,labels,fixVersions,duedate,status,issuetype,project,description,comment,issuelinks';

function adfToText(doc) {
  if (!doc) return '';
  if (typeof doc === 'string') return doc;
  const lines = [];
  const inline = (n) => (n.type === 'text' ? n.text || '' : n.type === 'hardBreak' ? '\n' : (n.content || []).map(inline).join(''));
  const block = (n, prefix) => {
    if (['paragraph', 'heading', 'codeBlock'].includes(n.type)) {
      lines.push(prefix + inline(n));
      return;
    }
    const childPrefix = n.type === 'listItem' ? '- ' : prefix;
    (n.content || []).forEach((c) => block(c, childPrefix));
  };
  block(doc, '');
  return lines.join('\n');
}

function textToAdf(text) {
  const paragraphs = String(text || '')
    .split(/\r?\n/)
    .filter((line) => line.trim().length)
    .map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] }));
  return { type: 'doc', version: 1, content: paragraphs.length ? paragraphs : [{ type: 'paragraph', content: [] }] };
}

function toJiraFields(fields) {
  const out = {};
  for (const [field, value] of Object.entries(fields)) {
    if (field === 'priority') out.priority = value == null ? null : { name: value };
    else if (field === 'assignee') out.assignee = value == null ? null : { accountId: value };
    else if (field === 'fixVersions') out.fixVersions = (value || []).map((name) => ({ name }));
    else out[field] = value;
  }
  return out;
}

function normalizeLink(link) {
  const other = link.inwardIssue || link.outwardIssue;
  if (!other) return null;
  const f = other.fields || {};
  return {
    direction: link.inwardIssue ? 'inward' : 'outward',
    type: link.type && link.type.name,
    key: other.key,
    projectKey: String(other.key).split('-')[0],
    status: f.status && f.status.name,
    statusCategory: f.status && f.status.statusCategory && f.status.statusCategory.key,
    issueType: f.issuetype && (f.issuetype.untranslatedName || f.issuetype.name),
    priority: f.priority ? f.priority.name : null,
    linkId: link.id,
  };
}

function normalizeIssue(raw) {
  const f = raw.fields || {};
  const description = adfToText(f.description);
  return {
    key: raw.key,
    projectKey: f.project ? f.project.key : String(raw.key).split('-')[0],
    issueType: f.issuetype && (f.issuetype.untranslatedName || f.issuetype.name),
    status: f.status && f.status.name,
    statusCategory: f.status && f.status.statusCategory && f.status.statusCategory.key,
    fields: {
      summary: f.summary ?? null,
      priority: f.priority ? f.priority.name : null,
      assignee: f.assignee ? f.assignee.accountId : null,
      labels: f.labels || [],
      fixVersions: (f.fixVersions || []).map((v) => v.name),
      duedate: f.duedate ?? null,
    },
    description,
    acceptanceCriteria: extractAcceptanceCriteria(description),
    comments: ((f.comment && f.comment.comments) || []).map((c) => ({ author: c.author && c.author.accountId, body: adfToText(c.body) })),
    links: (f.issuelinks || []).map(normalizeLink).filter(Boolean),
  };
}

function createForgeJira({ api = require('@forge/api'), mode = 'agent' } = {}) {
  const { route } = api;

  async function call(client, path, options = {}) {
    const res = await client.requestJira(path, {
      ...options,
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'en-US',
        'X-Force-Accept-Language': 'true',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    });
    const text = await res.text();
    const body = text ? safeJson(text) : null;
    return { ok: res.ok, status: res.status, body };
  }

  async function read(path) {
    let first;
    try {
      first = await call(api.asUser(), path);
      if (first.ok || mode === 'human' || ![401, 403, 404].includes(first.status)) return first;
    } catch (error) {
      if (mode === 'human') throw error;
    }
    return call(api.asApp(), path);
  }

  async function write(path, options) {
    if (mode !== 'human') throw new Error('Jira writes are only allowed from a human action in the Jira UI');
    const res = await call(api.asUser(), path, options);
    if (!res.ok) {
      const error = new Error(`Jira ${options.method} failed with ${res.status}: ${JSON.stringify(res.body)}`);
      error.status = res.status;
      throw error;
    }
    return res.body;
  }

  return {
    async getIssue(key) {
      const res = await read(route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Jira read failed with ${res.status}`);
      return normalizeIssue(res.body);
    },

    async getTransitions(key) {
      const res = await read(route`/rest/api/3/issue/${key}/transitions`);
      if (!res.ok) throw new Error(`Jira transitions read failed with ${res.status}`);
      return (res.body.transitions || []).map((t) => ({
        id: t.id,
        name: t.name,
        to: { name: t.to.name, statusCategory: t.to.statusCategory && t.to.statusCategory.key },
      }));
    },

    async transitionIssue(key, transitionId) {
      await write(route`/rest/api/3/issue/${key}/transitions`, { method: 'POST', body: JSON.stringify({ transition: { id: transitionId } }) });
    },

    async updateFields(key, fields) {
      await write(route`/rest/api/3/issue/${key}`, { method: 'PUT', body: JSON.stringify({ fields: toJiraFields(fields) }) });
    },

    async addComment(key, text) {
      await write(route`/rest/api/3/issue/${key}/comment`, { method: 'POST', body: JSON.stringify({ body: textToAdf(text) }) });
    },

    async getCreateMeta(projectKey) {
      const res = await read(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
      if (!res.ok) throw new Error(`Jira createmeta failed with ${res.status}`);
      const types = res.body.issueTypes || res.body.values || [];
      const out = [];
      for (const t of types) {
        const fieldsRes = await read(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes/${t.id}`);
        const fields = fieldsRes.ok ? fieldsRes.body.fields || fieldsRes.body.results || fieldsRes.body.values || [] : [];
        out.push({
          id: t.id,
          name: t.untranslatedName || t.name,
          subtask: !!t.subtask,
          hierarchyLevel: typeof t.hierarchyLevel === 'number' ? t.hierarchyLevel : undefined,
          fields: fields.map((f) => f.fieldId || f.key),
        });
      }
      return out;
    },

    async createIssue({ projectKey, issueTypeId, fields }) {
      const payload = { project: { key: projectKey }, issuetype: { id: issueTypeId }, summary: fields.summary };
      if (fields.description) payload.description = textToAdf(fields.description);
      Object.assign(payload, toJiraFields({ ...(fields.priority ? { priority: fields.priority } : {}), ...(fields.labels ? { labels: fields.labels } : {}) }));
      const body = await write(route`/rest/api/3/issue`, { method: 'POST', body: JSON.stringify({ fields: payload }) });
      return { key: body.key };
    },

    // Blocks links are verified after creation: if Jira stored the direction
    // the other way round, the link is replaced so "blocked" really is blocked.
    async linkIssues(link) {
      if (link.type !== 'Blocks') {
        await write(route`/rest/api/3/issueLink`, {
          method: 'POST',
          body: JSON.stringify({ type: { name: link.type || 'Relates' }, inwardIssue: { key: link.fromKey }, outwardIssue: { key: link.toKey } }),
        });
        return;
      }
      const create = (inward, outward) =>
        write(route`/rest/api/3/issueLink`, { method: 'POST', body: JSON.stringify({ type: { name: 'Blocks' }, inwardIssue: { key: inward }, outwardIssue: { key: outward } }) });
      await create(link.blockerKey, link.blockedKey);
      const blocked = await this.getIssue(link.blockedKey);
      const ok = blocked.links.some((l) => l.type === 'Blocks' && l.direction === 'inward' && l.key === link.blockerKey);
      if (ok) return;
      const wrong = blocked.links.find((l) => l.type === 'Blocks' && l.key === link.blockerKey);
      if (wrong && wrong.linkId) await write(route`/rest/api/3/issueLink/${wrong.linkId}`, { method: 'DELETE' });
      await create(link.blockedKey, link.blockerKey);
    },
  };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

module.exports = { createForgeJira, normalizeIssue, adfToText, textToAdf, toJiraFields };
