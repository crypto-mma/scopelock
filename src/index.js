'use strict';

// Forge entry point. The only file that touches @forge/* packages.
// Everything below src/core and src/handlers is plain Node and runs offline.

const api = require('@forge/api');
const Resolver = require('@forge/resolver').default;
const { createForgeStore } = require('./adapters/forge-store');
const { createForgeJira } = require('./adapters/forge-jira');
const { buildDeps } = require('./deps');
const { createActionHandlers } = require('./handlers/actions');
const { createResolvers, RESOLVER_KEYS } = require('./handlers/resolvers');

function appIdFromContext() {
  try {
    const ctx = api.getAppContext ? api.getAppContext() : null;
    return (ctx && ctx.appAri && ctx.appAri.appId) || null;
  } catch {
    return null;
  }
}

const agentDeps = () => buildDeps({ store: createForgeStore(), jira: createForgeJira({ api, mode: 'agent' }) });
const humanDeps = () => buildDeps({ store: createForgeStore(), jira: createForgeJira({ api, mode: 'human' }) });

const actions = createActionHandlers(agentDeps);
const resolvers = createResolvers(humanDeps, { appId: appIdFromContext });

const resolver = new Resolver();
for (const key of RESOLVER_KEYS) resolver.define(key, resolvers[key]);

exports.resolverHandler = resolver.getDefinitions();
exports.checkWritePolicy = actions.check_write_policy;
exports.proposeIssueChange = actions.propose_issue_change;
exports.listPendingProposals = actions.list_pending_proposals;
exports.verifyAuditChain = actions.verify_audit_chain;
