# ScopeLock Developer Setup and Deployment Guide

This guide covers building, verifying, deploying, and installing ScopeLock on an Atlassian Jira Cloud site with Forge.

## Prerequisites

- Node.js 22 or newer (`node -v`)
- An Atlassian developer account with a Jira Cloud site that has Rovo enabled
- An Atlassian API token created from `https://id.atlassian.com/manage-profile/security/api-tokens`

## 1. Local verification (offline, no login required)

```bash
npm ci
npm run check
```

`npm run check` runs repository hygiene and Forge limit checks, TypeScript UI Kit validation, the unit test suite (`npm test`), and the deterministic 30-scenario benchmark verification (`npm run bench:verify`).

## 2. Authenticate with Forge CLI

```bash
npx forge login
```

Or provide `FORGE_EMAIL` and `FORGE_API_TOKEN` as environment variables in your shell session (never commit credentials to the repository).

## 3. Lint and deploy to production

```bash
npx forge lint
npx forge deploy -e production
```

ScopeLock targets the registered Forge App ID `a9faa44d-625d-4b69-9357-53931bc7ad50` (runtime `nodejs24.x` on `arm64`, scopes `read:jira-work`, `write:jira-work`, `storage:app`).

## 4. Install into Jira only

Install ScopeLock into **Jira only** (do not install into Confluence; installing a `rovo:mcp` app across both Jira and Confluence can prevent external MCP tools from exposing on the endpoint):

```bash
npx forge install -e production --product jira --site <your-site>.atlassian.net
```

To upgrade an existing Jira installation after a new deployment:

```bash
npx forge install --upgrade -e production --product jira --site <your-site>.atlassian.net --non-interactive
```

Confirm with `npx forge install list` that Jira is on the latest production version and Confluence has 0 installations.

## 5. Seed demo data and verify inside Jira

1. Open any Jira project, then navigate to **Apps > ScopeLock Hub**.
2. Press **Load demo** to create the 7-issue release scenario in that project and configure the project allowlist automatically.
3. Open **ScopeLock Guardian** in Rovo chat to dry-run a blocked release transition or stage a field change.
4. Review and approve staged proposals in **ScopeLock Hub** or the **ScopeLock Guard** issue panel (**Approve and apply**), undo if needed (**Undo** / **Undo last change**), and verify the hash chain (**View full audit ledger** -> **Verify chain**).

## 6. External MCP setup (optional)

1. In Atlassian Administration, open **Apps > Sites > your site > Connected apps > ScopeLock** and enable its 4 tools (`check_write_policy`, `propose_issue_change`, `list_pending_proposals`, `verify_audit_chain`).
2. Add the remote MCP server `https://mcp.atlassian.com/forge/a9faa44d-625d-4b69-9357-53931bc7ad50` to your MCP client (for example Claude Code or Cursor) and complete OAuth 2.1 consent.
3. Copy `docs/external-agent-SKILL.md` into your client's skills directory.
