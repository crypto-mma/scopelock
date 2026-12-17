'use strict';

const { deepClone } = require('../core/canonical');
const { extractAcceptanceCriteria } = require('../core/policy');

// Deterministic in-memory Jira with the same normalized contract as forge-jira.js.
//
// Normalized issue:
//   { key, projectKey, issueType, status, statusCategory,
//     fields: { summary, priority, assignee, labels, fixVersions, duedate },
//     description, acceptanceCriteria, comments: [{ author, body }],
//     links: [{ direction, type, key, projectKey, status, statusCategory, issueType, priority }] }
//
// Workflow: every status can reach every other status unless the pair is
// listed in `lockedTransitions` ("From->To"), which lets tests model
// workflows that forbid moving an issue backwards.

const DEFAULT_STATUSES = {
  'To Do': 'new',
  'In Progress': 'indeterminate',
  'In Review': 'indeterminate',
  'Ready for Release': 'indeterminate',
  Done: 'done',
};

const DEFAULT_ISSUE_TYPES = [
  { id: '10001', name: 'Story', subtask: false },
  { id: '10002', name: 'Task', subtask: false },
  { id: '10003', name: 'Bug', subtask: false },
  { id: '10004', name: 'Epic', subtask: false },
  { id: '10005', name: 'Subtask', subtask: true },
];

const CREATE_FIELDS = ['summary', 'description', 'priority', 'labels', 'issuetype', 'project'];

function createMemoryJira({ statuses = DEFAULT_STATUSES, projects = ['DEMO', 'OPS'], lockedTransitions = [] } = {}) {
  const issues = new Map();
  const links = [];
  const history = [];
  const counters = new Map();
  const locked = new Set(lockedTransitions);
  const nextNumber = new Map(projects.map((p) => [p, 1]));
  const projectMeta = new Map(projects.map((p) => [p, deepClone(DEFAULT_ISSUE_TYPES)]));

  function count(name) {
    counters.set(name, (counters.get(name) || 0) + 1);
  }

  function requireIssue(key) {
    const issue = issues.get(key);
    if (!issue) {
      const error = new Error(`Issue ${key} does not exist`);
      error.status = 404;
      throw error;
    }
    return issue;
  }

  function categoryOf(status) {
    return statuses[status] || 'indeterminate';
  }

  function normalizedLinks(key) {
    const out = [];
    for (const link of links) {
      let otherKey = null;
      let direction = null;
      if (link.type === 'Blocks') {
        if (link.blockedKey === key) [otherKey, direction] = [link.blockerKey, 'inward'];
        else if (link.blockerKey === key) [otherKey, direction] = [link.blockedKey, 'outward'];
      } else if (link.fromKey === key || link.toKey === key) {
        [otherKey, direction] = [link.fromKey === key ? link.toKey : link.fromKey, 'outward'];
      }
      if (!otherKey) continue;
      const other = issues.get(otherKey);
      if (!other) continue;
      out.push({
        direction,
        type: link.type,
        key: other.key,
        projectKey: other.projectKey,
        status: other.status,
        statusCategory: categoryOf(other.status),
        issueType: other.issueType,
        priority: other.fields.priority,
      });
    }
    return out;
  }

  function normalize(issue) {
    return deepClone({
      key: issue.key,
      projectKey: issue.projectKey,
      issueType: issue.issueType,
      status: issue.status,
      statusCategory: categoryOf(issue.status),
      fields: issue.fields,
      description: issue.description,
      acceptanceCriteria: extractAcceptanceCriteria(issue.description),
      comments: issue.comments,
      links: normalizedLinks(issue.key),
    });
  }

  const api = {
    async getIssue(key) {
      count('getIssue');
      const issue = issues.get(key);
      return issue ? normalize(issue) : null;
    },

    async getTransitions(key) {
      count('getTransitions');
      const issue = requireIssue(key);
      return Object.keys(statuses)
        .filter((to) => to !== issue.status && !locked.has(`${issue.status}->${to}`))
        .map((to) => ({ id: `t:${to}`, name: `Move to ${to}`, to: { name: to, statusCategory: categoryOf(to) } }));
    },

    async transitionIssue(key, transitionId, { actor } = {}) {
      count('transitionIssue');
      const issue = requireIssue(key);
      const target = String(transitionId).replace(/^t:/, '');
      if (!(target in statuses) || locked.has(`${issue.status}->${target}`)) {
        const error = new Error(`Transition ${transitionId} is not available for ${key}`);
        error.status = 400;
        throw error;
      }
      history.push({ key, field: 'status', from: issue.status, to: target, by: actor || null });
      issue.status = target;
    },

    async updateFields(key, fields, { actor } = {}) {
      count('updateFields');
      const issue = requireIssue(key);
      for (const [field, value] of Object.entries(fields)) {
        history.push({ key, field, from: deepClone(issue.fields[field]), to: deepClone(value), by: actor || null });
        issue.fields[field] = deepClone(value);
      }
    },

    async addComment(key, body, { actor } = {}) {
      count('addComment');
      const issue = requireIssue(key);
      issue.comments.push({ author: actor || 'app', body });
    },

    async getCreateMeta(projectKey) {
      count('getCreateMeta');
      const types = projectMeta.get(projectKey);
      if (!types) return [];
      return types.map((t) => ({ ...t, fields: [...CREATE_FIELDS] }));
    },

    async createIssue({ projectKey, issueTypeId, fields }) {
      count('createIssue');
      const type = (projectMeta.get(projectKey) || []).find((t) => t.id === issueTypeId);
      if (!type) throw new Error(`Issue type ${issueTypeId} is not available in ${projectKey}`);
      const number = nextNumber.get(projectKey);
      nextNumber.set(projectKey, number + 1);
      const key = `${projectKey}-${number}`;
      issues.set(key, {
        key,
        projectKey,
        issueType: type.name,
        status: fields.status || 'To Do',
        fields: {
          summary: fields.summary,
          priority: fields.priority ?? 'Medium',
          assignee: fields.assignee ?? null,
          labels: fields.labels ?? [],
          fixVersions: fields.fixVersions ?? [],
          duedate: fields.duedate ?? null,
        },
        description: fields.description || '',
        comments: [],
      });
      return { key };
    },

    async linkIssues(link) {
      count('linkIssues');
      if (link.type === 'Blocks') {
        requireIssue(link.blockerKey);
        requireIssue(link.blockedKey);
        links.push({ type: 'Blocks', blockerKey: link.blockerKey, blockedKey: link.blockedKey });
      } else {
        requireIssue(link.fromKey);
        requireIssue(link.toKey);
        links.push({ type: link.type || 'Relates', fromKey: link.fromKey, toKey: link.toKey });
      }
    },
  };

  // Test helpers, not part of the adapter contract.
  const testing = {
    history,
    calls: (name) => counters.get(name) || 0,
    resetCalls: () => counters.clear(),
    setStatus(key, status) {
      requireIssue(key).status = status;
    },
    lock(from, to) {
      locked.add(`${from}->${to}`);
    },
    setIssueTypes(projectKey, types) {
      projectMeta.set(projectKey, deepClone(types));
      if (!nextNumber.has(projectKey)) nextNumber.set(projectKey, 1);
    },
    snapshot(key) {
      return deepClone(requireIssue(key));
    },
    exists: (key) => issues.has(key),
    // Only the unguarded baseline uses this; ScopeLock exposes no delete path.
    deleteIssue(key) {
      count('deleteIssue');
      requireIssue(key);
      issues.delete(key);
    },
  };

  return { ...api, testing };
}

module.exports = { createMemoryJira, DEFAULT_STATUSES };
