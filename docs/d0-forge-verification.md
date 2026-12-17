# Forge Verification Log

Verification record for ScopeLock (`ari:cloud:ecosystem::app/a9faa44d-625d-4b69-9357-53931bc7ad50`) across local deterministic tooling and live Jira Cloud Forge deployment.

## Toolchain

| Item | Result |
|---|---|
| Node / npm | Node 22.24.0, npm 10.9.9 |
| `@forge/cli` | 16.2.0 (local devDependency; `npx forge --version` prints 16.2.0) |
| CLI engine range | `^22.23.4 \|\| ^24.22.1 \|\| >=26.12.1` |
| Bundled `@forge/manifest` | 13.11.0 |
| Runtime | `nodejs24.x` on `arm64`, 256 MB |

## Local offline verification (`npm run check`)

`npm run check` verifies the repository without network access or credentials:
- Hygiene checks: 0 em dashes, 0 local filesystem paths, 0 secrets, clean author/committer identity (`crypto-mma <crypto-mma@users.noreply.github.com>`).
- Manifest limits:
  - Jira only (no Confluence modules, avoiding forum topic 46161 where dual Jira + Confluence installs block external MCP tool exposure).
  - `app.rovo`: tag `scplock` (7 chars), description 80/100 chars, keywords 32/50 chars.
  - Exactly 4 primitive-input actions shared by `rovo:mcp`, `rovo:agent`, and `rovo:skill`.
  - `rovo:skill`: `scopelock-release-guard` (23/55 chars), `allowed-tools` covers all 4 dependencies, no scripts or executables.
  - 3 scopes only: `read:jira-work`, `write:jira-work`, `storage:app`.
  - Zero egress, zero Forge LLM modules or SDKs.
- Offline `@forge/manifest` 13.11.0 semantic validation: passes with 0 errors and 0 warnings once the known `app.rovo` schema gap is accounted for (Forge docs require `app.rovo` from 2027-01-05; the bundled local schema lags behind the server-side validator).
- UI Kit verification (`npm run check:ui`): TypeScript 5.9.2 type-checks `hub.jsx`, `panel.jsx`, `shared.jsx` and verifies all `@forge/react` named imports exist at runtime.
- Unit & UI regression tests (`npm test`) and deterministic 30-scenario benchmark reproduction (`npm run bench:verify`).

## Live Forge production deployment & Jira Cloud verification

Last verified: `2026-12-17T15:43Z`

| Check | Status | Notes |
|---|---|---|
| App registration | Verified | App ID `a9faa44d-625d-4b69-9357-53931bc7ad50` |
| Live `forge lint` | Verified | `No issues found.` (0 errors, 0 warnings, including `app.rovo`) |
| Production deploy (`forge deploy -e production`) | Verified | Deployed production version `2.2.0` (0 egress, 3 scopes) |
| Installation scope (`forge install list`) | Verified | Jira-only installation (`production`, major version `2` / `2.2.0`, `Up-to-date`); 0 Confluence installations |
| UI Kit screens in Jira | Verified | `ScopeLock Hub` project page and `ScopeLock Guard` issue panel render natively; Guard refreshes parent Jira issue view on approve/undo |
| Localized Jira `createmeta` & **Load demo** | Verified | `Accept-Language: en-US`, `X-Force-Accept-Language: true`, and `untranslatedName` selection avoid localized Epic mis-selection |
| Rovo **ScopeLock Guardian** | Verified | Invokes shared actions (`check_write_policy`, `propose_issue_change`, `list_pending_proposals`, `verify_audit_chain`) |
| External MCP OAuth 2.1 endpoint (`https://mcp.atlassian.com/forge/a9faa44d-625d-4b69-9357-53931bc7ad50`) | Discovery verified; live tool invocation pending | `POST` returns HTTP 401 with RFC 9728 `WWW-Authenticate` pointing to `/.well-known/oauth-protected-resource/forge/a9faa44d-625d-4b69-9357-53931bc7ad50` (HTTP 200); live tool execution requires site admin Connected apps tool enablement and interactive OAuth 2.1 consent |
| Public Developer Console sharing link | Pending | Kept private until final submission release |
