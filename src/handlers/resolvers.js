'use strict';

const { seedDemoRelease } = require('../core/demo-seed');

// UI resolvers for the Jira project page (ScopeLock Hub) and issue panel
// (ScopeLock Guard). These are the only entry points that can write to Jira,
// and they act as the signed-in human (context.accountId).

const RESOLVER_KEYS = Object.freeze([
  'getHubState',
  'savePolicy',
  'approveProposal',
  'rejectProposal',
  'rollbackProposal',
  'seedDemoRelease',
  'verifyChain',
  'getIssueGuardState',
]);

const DEFAULT_APP_ID = 'a9faa44d-625d-4b69-9357-53931bc7ad50';
const MCP_ENDPOINT_PREFIX = 'https://mcp.atlassian.com/forge/';

// Forge UI resolvers supply context.accountId (without needing read:jira-user).
// Preserve displayName when the host context provides it; otherwise fall back cleanly.
function humanFrom(context) {
  const accountId = (context && (context.accountId || (context.principal && context.principal.accountId))) || null;
  const displayName = (context && (context.displayName || (context.principal && context.principal.displayName))) || null;
  return displayName
    ? { kind: 'human', accountId, displayName, channel: 'jira-ui' }
    : { kind: 'human', accountId, channel: 'jira-ui' };
}

function extensionProjectKey(context) {
  const ext = (context && context.extension) || {};
  return (ext.project && ext.project.key) || (ext.issue && String(ext.issue.key || '').split('-')[0]) || null;
}

function createResolvers(makeDeps, { appId = null } = {}) {
  const wrap = (fn) => async (req = {}) => {
    const context = req.context || {};
    try {
      return await fn(req.payload || {}, context, await makeDeps(context));
    } catch (error) {
      return { status: 'ERROR', code: error.code || 'UNEXPECTED', message: String(error.message || error) };
    }
  };

  return {
    getHubState: wrap(async (payload, context, { governance }) => {
      const id = typeof appId === 'function' ? appId() : appId;
      return {
      status: 'OK',
      projectKey: extensionProjectKey(context),
      mcp: {
        endpoint: `${MCP_ENDPOINT_PREFIX}${id || DEFAULT_APP_ID}`,
        enablement: [
          'Install ScopeLock on Jira only (not Confluence)',
          'Atlassian Administration > Apps > Sites > your site > Connected apps > ScopeLock > turn on the 4 tools',
          'Add this endpoint and SKILL.md to your MCP client, then approve the OAuth consent',
          'Press Load demo in this project',
        ],
      },
      ...(await governance.getHubState()),
      };
    }),
    savePolicy: wrap((payload, context, { governance }) => governance.savePolicy(payload.policy || {}, humanFrom(context))),
    approveProposal: wrap((payload, context, { governance }) => governance.approveProposal(String(payload.proposalId || ''), humanFrom(context))),
    rejectProposal: wrap((payload, context, { governance }) => governance.rejectProposal(String(payload.proposalId || ''), humanFrom(context), payload.reason)),
    rollbackProposal: wrap((payload, context, { governance }) => governance.rollbackProposal(String(payload.proposalId || ''), humanFrom(context))),
    seedDemoRelease: wrap((payload, context, deps) =>
      seedDemoRelease({ ...deps, projectKey: extensionProjectKey(context), actor: humanFrom(context), force: payload.force === true }),
    ),
    verifyChain: wrap(async (payload, context, { ledger }) => ({ status: 'OK', verdict: await ledger.verifyAuditChain(), recent: await ledger.recent(20) })),
    getIssueGuardState: wrap((payload, context, { governance }) => {
      const ext = context.extension || {};
      return governance.getIssueGuardState((ext.issue && ext.issue.key) || '');
    }),
  };
}

module.exports = { createResolvers, RESOLVER_KEYS, DEFAULT_APP_ID, MCP_ENDPOINT_PREFIX, humanFrom, extensionProjectKey };
