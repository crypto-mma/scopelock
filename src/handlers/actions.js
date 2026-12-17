'use strict';

// The 4 shared action handlers. The same functions back the rovo:mcp tools,
// the rovo:agent actions and the rovo:skill dependencies.
// Actions can read and stage; they never write to Jira.
//
// Caller identity comes only from the Forge invocation context (context.accountId),
// never from an input field, so an agent cannot claim to be someone else.

const ACTION_KEYS = Object.freeze(['check_write_policy', 'propose_issue_change', 'list_pending_proposals', 'verify_audit_chain']);

// Forge shared action invocations do not expose a verifiable runtime field
// distinguishing Rovo Chat from external MCP clients, so channel is unified
// honestly to 'agent-action'.
function callerFrom(context) {
  const accountId = (context && (context.accountId || (context.principal && context.principal.accountId))) || null;
  return { kind: 'agent', accountId, channel: 'agent-action' };
}

function parseFieldsJson(text) {
  if (text === undefined || text === null || String(text).trim() === '') return { fields: {} };
  try {
    const value = JSON.parse(String(text));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'fieldsJson must be a JSON object such as {"priority":"High"}' };
    return { fields: value };
  } catch {
    return { error: 'fieldsJson is not valid JSON' };
  }
}

function optionalString(value) {
  return value === undefined || value === null || String(value).trim() === '' ? null : String(value).trim();
}

function createActionHandlers(makeDeps) {
  const wrap = (fn) => async (payload = {}, context = {}) => {
    try {
      return await fn(payload || {}, context || {}, await makeDeps(context || {}));
    } catch (error) {
      return { status: 'ERROR', code: error.code || 'UNEXPECTED', message: String(error.message || error) };
    }
  };

  return {
    check_write_policy: wrap(async (payload, context, { governance }) => {
      const parsed = parseFieldsJson(payload.fieldsJson);
      if (parsed.error) return { status: 'INVALID_INPUT', errors: [parsed.error] };
      return governance.checkWritePolicy({
        issueKey: payload.issueKey,
        fields: parsed.fields,
        targetStatus: optionalString(payload.targetStatus),
        operation: optionalString(payload.operation) || 'UPDATE',
        depth: payload.depth,
        actor: callerFrom(context),
      });
    }),

    propose_issue_change: wrap(async (payload, context, { governance }) => {
      const parsed = parseFieldsJson(payload.fieldsJson);
      if (parsed.error) return { status: 'INVALID_INPUT', errors: [parsed.error] };
      return governance.proposeIssueChange({
        issueKey: payload.issueKey,
        fields: parsed.fields,
        targetStatus: optionalString(payload.targetStatus),
        rationale: optionalString(payload.rationale) || '',
        operation: optionalString(payload.operation) || 'UPDATE',
        actor: callerFrom(context),
      });
    }),

    list_pending_proposals: wrap(async (payload, context, { governance }) => {
      const proposals = await governance.listPendingProposals({ projectKey: optionalString(payload.projectKey) });
      return { status: 'OK', count: proposals.length, proposals };
    }),

    verify_audit_chain: wrap(async (payload, context, { ledger }) => {
      const limit = Math.min(Math.max(Number(payload.limit) || 5, 1), 50);
      const verdict = await ledger.verifyAuditChain();
      return { status: verdict.valid ? 'VALID' : 'TAMPERED', verdict, recent: await ledger.recent(limit) };
    }),
  };
}

module.exports = { createActionHandlers, ACTION_KEYS, callerFrom, parseFieldsJson };
