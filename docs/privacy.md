# ScopeLock Privacy Policy

Last updated: 2026-12-18

## Overview

ScopeLock is a Jira-only Atlassian Forge application (App ID `a9faa44d-625d-4b69-9357-53931bc7ad50`) that enforces policy checks, human approval, pre-apply snapshots, and a SHA-256 hash-chained audit ledger for AI agent changes to Jira issues.

## Zero external transmission (0-egress)

- ScopeLock declares **no** `permissions.external` entries, **no** remote backends, and **no** third-party or Forge LLM API calls.
- All policy evaluation, proposal staging, snapshot creation, and audit-chain verification execute strictly inside Atlassian Forge's hosted runtime (`nodejs24.x`).
- No Jira issue content, user identifiers, policies, or audit records ever leave the Atlassian Cloud boundary.

## Data stored in Atlassian Forge KVS

ScopeLock uses Atlassian Forge Key-Value Storage (`storage:app`), scoped per installed Jira site, to store only the minimum operational state required for governance:

| Key prefix | Stored fields | Purpose |
|---|---|---|
| `policy:current` | Allowed project keys, issue types, fields, governance mode, release-gate flags | Enforce deterministic write rules |
| `proposal:<id>` | Issue key, project key, issue type, before/after field diff, transition target, rationale text, proposer `accountId` (and optional `displayName` if provided by host context), decision metadata | Stage AI agent requests for human approval |
| `decision:<id>` | Atomic approval or rejection outcome, reviewer `accountId`, timestamp | Prevent duplicate or conflicting decisions |
| `snapshot:<id>` | Pre-apply field values, status, status category, SHA-256 hash | Enable one-click rollback after approval |
| `rollback:<id>` | Rollback actor `accountId`, timestamp | Ensure rollback idempotency |
| `audit:meta`, `audit:<seq>` | Sequential index, UTC timestamp, event type (allowed, blocked, staged, approved, rejected, rolled back, policy updated, demo seeded), actor `accountId` (and optional `displayName`), issue key, detail summary, `prevHash`, `entryHash` | Maintain tamper-evident SHA-256 audit log |
| `demo:<projectKey>` | Keys of demo issues created when a user presses **Load demo** | Keep demo seeding idempotent |

## Jira permissions

ScopeLock requests only three Forge scopes:
- `read:jira-work`: read allowlisted issues, links, transitions, and project create metadata.
- `write:jira-work`: apply human-approved edits, transitions, rollbacks, attribution comments, and optional demo seed issues strictly as the signed-in Jira user (`asUser()`).
- `storage:app`: read and write operational governance state in Forge KVS.

ScopeLock does **not** request `read:jira-user` or any external egress permissions.

## Data retention and deletion

- Operational records remain in the installed site's Atlassian Forge KVS storage for as long as ScopeLock is installed so teams can audit history and verify the SHA-256 chain.
- Uninstalling ScopeLock from a Jira site removes access to the app and subjects its Forge hosted storage to Atlassian Forge's standard data retention and deletion lifecycle.
- Jira attribution comments posted upon approval or rollback live on the Jira issues themselves and are governed by your Jira site's own retention and deletion controls.
- For privacy inquiries or deletion assistance, open an issue at `https://github.com/crypto-mma/scopelock/issues`.
