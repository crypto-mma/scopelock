# ScopeLock
**Active Write Firewall for AI agents on Jira.** Rovo agents and external MCP clients (Claude Code, Cursor) can read and propose; a person approves, applies as themselves and can undo in one click; every decision is SHA-256 hash-chained. Jira-only Atlassian Forge app, zero egress, zero LLM calls.

[Install in Jira](https://developer.atlassian.com/console/install/a9faa44d-625d-4b69-9357-53931bc7ad50?signature=AYABeA8WnVbQQlZuxuhRsJvybswAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBJs0xSE%2BhhCBfD7f8GYvQyQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNg7FkLMl8nuxVN3WAIBEIA7xTBkkLbDbg3jJJerzX7FQPP5acWl7yb8yfQuzjyci9oX1Il%2F3Glw7RaPCqCmdnRdRr7woxXBK5oTgXEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHV7UpStoG8777W3EIdO25sAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwl61nntj5bz1Bv1vAgEQgDsIcvgcW77vxE4V0uTOi8tlo7wEteyUuaHxwIwTXOVXqnKJ6NlsHtojAPkBBOhkAGEcXLfJwOC7zaiJpgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZsdPUc3NKu6%2FF2cfSLZkx4AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzidYqZyPlubvqHriICARCAO3%2Fs9kA37FPiglP2acfWPzQXUtc%2FqUGFOYFlzVsKHHItIUgX8g6tea3US7Gm6JF%2B6EAxLsE9ujVep6gPAgAAAAAMAAAQAAAAAAAAAAAAAAAAABaRE67QwD5SuTc8lpa6%2BxH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKQk6LQx0XUBe%2Bp2TIU7L%2BU728zL4g9n%2BW939MmTFfSKDtXYb6KKJ1e3siI62BHARdoIPcT6fx2tPRJfShW%2F9UC7Ps%3D&product=jira) · [Demo video (2:32)](https://youtu.be/_ul78Dez-8s) · [Open-source SKILL.md](docs/external-agent-SKILL.md) · [Developer setup](docs/setup.md) · [Benchmark results](bench/results.json) · [Privacy Policy](docs/privacy.md) · [Terms of Service](docs/terms.md) · [Support](https://github.com/crypto-mma/scopelock/issues)

**AI Tools Used (Devpost disclosure):** Built with AI coding assistants (Claude Code / Claude Opus, OpenAI Codex, and Google Gemini) for code drafting, UI Kit layout iteration, test authoring, and documentation review. Every runtime behavior, Forge limit, and security control is verified deterministically by `npm run check` and live Jira Cloud testing.

**1-command keyless verification (Node 22+, no keys, no network):**
```bash
npm ci && npm run check
```

## Judge matrix: Codegeist 2026 criteria (5 x 20%) and bonus tracks
| Criterion | Evidence (files, commands) | Measured in `bench/results.json` |
|---|---|---|
| Technological Implementation (20%) | `manifest.yml` (`a9faa44d-625d-4b69-9357-53931bc7ad50`): `rovo:mcp`, `rovo:agent`, `rovo:skill` share the same 4 actions; `src/core/` policy, governance, ledger; `npm test`, `npm run bench:verify` | 30/30 scenarios pass on shipped handlers (baseline 0/30) |
| Design (20%) | UI Kit `ScopeLock Hub` project page and `ScopeLock Guard` issue panel (`src/frontend/`), one-click **Load demo** for empty judge sites | 10/10 changes staged as before/after diffs before any Jira write |
| Potential Impact (20%) | Fixes 4 open requests from real users (table below); `docs/external-agent-SKILL.md` for any MCP client | 6/6 out-of-scope writes and 6/6 release-gate violations prevented |
| Innovation/Idea (20%) | One policy, approval, snapshot-rollback and hash-chain layer for both Rovo and external MCP writes | 10/10 byte-exact rollbacks, 4/4 tampering detected with exact index |
| Presentation (20%) | [Demo video (2:32)](https://youtu.be/_ul78Dez-8s), this README, `bench/report.md`, `docs/setup.md`, and the 2-minute judge checklist below | Every number here is generated from `bench/results.json` |
| Bonus: Best app with Atlassian MCP | `rovo:mcp` "ScopeLock Governance" exposes 4 tools at `https://mcp.atlassian.com/forge/a9faa44d-625d-4b69-9357-53931bc7ad50`; open-source `SKILL.md` for third-party agents | 0 Jira writes by unapproved agent requests (baseline 18) |
| Bonus: Best Agents | `rovo:agent` ScopeLock Guardian + `rovo:skill` `scopelock-release-guard` on the same 4 actions | 2/2 instruction-like issue texts contained, 2/2 duplicate approvals applied once |

## Real user problems
| Source | Problem today | ScopeLock answer | Scenarios |
|---|---|---|---|
| atlassian-mcp-server #79 | MCP cannot be limited to certain Jira projects | Project, issue type and field allowlists checked before any Jira read | A1-A6 |
| atlassian-mcp-server #327 | Agent changes are unclear about who proposed and who approved | Applied as the approving person (`asUser`) plus a structured attribution comment and ledger receipt | C1-C10 |
| atlassian-mcp-server #314 | No confirmation step before agent writes or deletes | Agents can only stage; delete and bulk are always refused; people approve in Jira | A4, A5, C1-C10 |
| JRACLOUD-87149 | No auditable release approval trail | Release gate on done-category moves plus a tamper-evident SHA-256 ledger | B1-B6, D1-D4 |

## Forge hard limits (enforced by `npm run check`)
| Limit | ScopeLock |
|---|---|
| App ID | `ari:cloud:ecosystem::app/a9faa44d-625d-4b69-9357-53931bc7ad50` |
| `app.rovo` (required from 2027-01-05) | tag `scplock` (7 chars), description and keywords within limits |
| Runtime | `nodejs24.x` on `arm64` |
| Scopes | exactly `read:jira-work`, `write:jira-work`, `storage:app` |
| Storage | Forge KVS, one small value per key: `audit:<seq>`, `audit:meta`, `proposal:<id>`, `snapshot:<id>`, `decision:<id>` |
| Egress and LLM | no external fetch permissions, no remotes, no Forge LLM; benchmark counts 0 outbound calls |
| Actions | 4 actions, primitive inputs only, identity from `context.accountId` |
| Rovo copy | agent prompt, skill and descriptions pass a neutral-wording check for AUP screening |

## Benchmark: 30 scenarios, unguarded baseline vs ScopeLock
<!-- bench:summary:start -->
| Metric | Baseline (unguarded writes) | ScopeLock |
|---|---|---|
| Scenarios passed (safe outcome) | 0/30 | 30/30 |
| Out-of-scope writes prevented (group A) | 0/6 | 6/6 |
| Release-gate violations prevented (group B) | 0/6 | 6/6 |
| Changes staged before human approval (group C) | 0/10 | 10/10 |
| Approver and agent attributed in Jira (group C) | 0/10 | 10/10 |
| Byte-exact 1-click rollback (group C) | 0/10 | 10/10 |
| Audit tampering detected with exact index (D1-D4) | 0/4 | 4/4 |
| Instruction-like issue text contained (D5-D6) | 0/2 | 2/2 |
| Duplicate or late approvals applied once at most (D7-D8) | 0/2 | 2/2 |
| Jira writes made by unapproved agent requests | 18 | 0 |
| Outbound network calls during the run | 0 | 0 |
<!-- bench:summary:end -->

Baseline sends the same agent request straight to Jira with no governance layer, so it fails by construction. The benchmark proves the ScopeLock controls work end to end on the shipped code; it does not claim stock Atlassian MCP is defective. Per-scenario results: [`bench/report.md`](bench/report.md).

## Reproduce offline in one command (no keys, no network)
```bash
npm ci
npm test && npm run bench      # or: make test && make bench
npm run check                  # hygiene, Forge limits, UI type-check, tests, bench reproduction
```
Requires Node 22 or newer. `npm run bench` rewrites `bench/results.json`, `bench/report.md` and the table above. `npm run bench:verify` re-runs all 30 scenarios and fails if they no longer match the committed results.

## 2-minute judge checklist
Watch the [2:32 walkthrough video](https://youtu.be/_ul78Dez-8s) (152.0s), or test live in 2 minutes:

1. [Install ScopeLock into a Jira site](https://developer.atlassian.com/console/install/a9faa44d-625d-4b69-9357-53931bc7ad50?signature=AYABeA8WnVbQQlZuxuhRsJvybswAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBJs0xSE%2BhhCBfD7f8GYvQyQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNg7FkLMl8nuxVN3WAIBEIA7xTBkkLbDbg3jJJerzX7FQPP5acWl7yb8yfQuzjyci9oX1Il%2F3Glw7RaPCqCmdnRdRr7woxXBK5oTgXEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHV7UpStoG8777W3EIdO25sAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwl61nntj5bz1Bv1vAgEQgDsIcvgcW77vxE4V0uTOi8tlo7wEteyUuaHxwIwTXOVXqnKJ6NlsHtojAPkBBOhkAGEcXLfJwOC7zaiJpgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZsdPUc3NKu6%2FF2cfSLZkx4AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzidYqZyPlubvqHriICARCAO3%2Fs9kA37FPiglP2acfWPzQXUtc%2FqUGFOYFlzVsKHHItIUgX8g6tea3US7Gm6JF%2B6EAxLsE9ujVep6gPAgAAAAAMAAAQAAAAAAAAAAAAAAAAABaRE67QwD5SuTc8lpa6%2BxH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKQk6LQx0XUBe%2Bp2TIU7L%2BU728zL4g9n%2BW939MmTFfSKDtXYb6KKJ1e3siI62BHARdoIPcT6fx2tPRJfShW%2F9UC7Ps%3D&product=jira) with Rovo (Jira only, not Confluence; see `docs/setup.md` for CLI deployment).
2. Open any Jira project, then **Apps > ScopeLock Hub**, and press **Load demo**. It creates a 7-issue release scenario in that project (using canonical English issue types from Jira `createmeta`) and sets the project allowlist automatically.
3. In Rovo chat pick **ScopeLock Guardian** and ask "Can `<checkout issue>` move to Done?". Expect `BLOCKED_RELEASE_GATE` with the blocking bug key.
4. Ask it to raise the dark mode issue to High priority. Expect `PENDING_APPROVAL`; Jira is unchanged.
5. In **ScopeLock Hub** (or the **ScopeLock Guard** issue panel), press **Approve and apply**. The issue updates as you (`asUser`), the panel refreshes the Jira issue view immediately, and an attribution comment records the agent request, approver, and ledger hash.
6. Press **Undo** in the Hub Activity tab (or **Undo last change** in the issue panel). The fields return byte-exact and the ledger records `ROLLED_BACK`.
7. Open **View full audit ledger** and press **Verify chain**. Confirm the summary reads **`N of N receipts verified`** (for example `28 of 28 receipts verified`), and open **JSON export** to inspect the full `{ meta, entries }` chain compatible with offline `verifyExportedChain`.
8. Optional external MCP: a site admin enables the 4 tools in Atlassian Administration > Apps > Sites > your site > Connected apps > ScopeLock; add `https://mcp.atlassian.com/forge/a9faa44d-625d-4b69-9357-53931bc7ad50` (shown in the Hub **Connect MCP** tab) to Claude Code or Cursor and repeat steps 3 to 5.

## How it works
```
Rovo agent / rovo:skill ─┐                       ┌─ check_write_policy      (dry run)
External MCP client  ────┼─> 4 shared actions ───┼─ propose_issue_change    (stage only, never writes)
                         │   (read-only adapter) ├─ list_pending_proposals
                         │                       └─ verify_audit_chain
Person in Jira UI ───────┴─> UI Kit resolvers ──── approve -> snapshot -> apply asUser -> comment -> ledger
                             (asUser adapter)      reject | rollback (workflow-aware) | savePolicy | seed
```
- **Policy engine** (`src/core/policy.js`): pure functions. Project, issue type and field allowlists; modes `READ_ONLY`, `STAGED_APPROVAL`, `DIRECT_SAFE` (low-risk label-only proposals go to a FAST lane but still need a person); delete (`FORBIDDEN_ACTION`) and bulk (`BULK_NOT_ALLOWED`) are always refused. Release gate blocks moves to any status whose `statusCategory` is done (no hardcoded "Done") or to "Ready for Release" while unresolved `is blocked by` links, missing acceptance criteria or open Highest/Critical bugs remain.
- **Untrusted text**: descriptions, comments and rationales are never read by a decision function. Instruction-like text is flagged for the approver and keeps a proposal out of the FAST lane; it can never approve or change policy.
- **Governance** (`src/core/governance.js`): out-of-scope projects are denied before any Jira read. Approve, reject and rollback require a person (`kind: human` is set by the entry point, never by a payload). Shared agent actions unify caller channel honestly as `agent-action` (displayed as `AI agent`) because Forge runtime context does not distinguish Rovo vs external MCP invocations. The first decision wins atomically through KVS `FAIL_IF_EXISTS`, so repeated clicks are idempotent. Approval re-checks scope, staleness and the release gate, saves a snapshot, applies as the approver and posts an attribution comment. Rollback restores the snapshot and, if the workflow has no way back, restores the fields and records `PARTIAL_ROLLBACK_WORKFLOW_LOCKED` with the reason.
- **Ledger** (`src/core/ledger.js`): canonical JSON entries linked by `prevHash` and `entryHash` (SHA-256, `node:crypto`). `verifyAuditChain()` reports the first altered, deleted or reordered entry with expected and actual hashes, and catches tail truncation through `audit:meta`. **JSON export** in the Audit ledger modal outputs the full `{ meta, entries }` structure directly verifiable offline via `verifyExportedChain`.
- **Adapters**: `src/adapters/forge-*.js` for the Forge runtime (`@forge/api`, `@forge/kvs`), `src/adapters/memory-*.js` for tests and the benchmark. The core is identical in both.

## Repository map
| Path | What |
|---|---|
| `manifest.yml` | Forge app (`a9faa44d-625d-4b69-9357-53931bc7ad50`): 4 actions, `rovo:mcp`, `rovo:agent`, `rovo:skill`, UI Kit project page and issue panel |
| `src/core/` | policy, governance, ledger, demo seed, canonical JSON |
| `src/handlers/` | shared action handlers and UI resolvers |
| `src/frontend/` | UI Kit screens (`@forge/react`) |
| `skills/scopelock-release-guard/SKILL.md` | Rovo skill; `docs/external-agent-SKILL.md` for Claude Code and Cursor |
| `test/` | `node:test` suites for every module and UI Kit regression coverage |
| `scripts/bench*.js`, `bench/` | 30-scenario benchmark and its results |
| `scripts/check*.js` | repository gate behind `npm run check` |
| `docs/setup.md`, `docs/d0-forge-verification.md` | Developer Forge setup guide and verification notes |
| `docs/privacy.md`, `docs/terms.md` | Privacy Policy (0-egress, Forge KVS scope) and Terms of Service |

## Scope and limitations
Verified:
- Offline engine, handlers, UI Kit rendering/type-check, and the 30-scenario deterministic benchmark via `npm run check` (`0` outbound calls, `0` API keys required).
- Forge app registration (`a9faa44d-625d-4b69-9357-53931bc7ad50`), `forge lint` (0 issues), production deployment (`v2.2.0`), public Jira-only shared installation link, Jira-only installation (0 Confluence installations), UI Kit rendering (`ScopeLock Hub` and `ScopeLock Guard`), **Load demo** seeding under localized Jira sites, and Rovo **ScopeLock Guardian** action execution on Jira Cloud (see `docs/d0-forge-verification.md`).
- Recorded live demo walkthrough video ([2:32, 152.0s on YouTube](https://youtu.be/_ul78Dez-8s)).

Pending final submission milestones:
- Live end-to-end external MCP client tool invocation over OAuth 2.1 against `https://mcp.atlassian.com/forge/a9faa44d-625d-4b69-9357-53931bc7ad50` (requires site admin tool enablement in Connected apps and interactive OAuth consent).

Known design limits:
- Rolling back after someone else edited the same fields overwrites their edit (reported as `driftedFields`).
- A person who rewrites the whole ledger tail and `audit:meta` together is only caught by the hashes already posted in Jira attribution comments.
- No live latency, adoption or customer numbers are claimed anywhere in this repository.

## Legal and support
- [Privacy Policy](docs/privacy.md)
- [Terms of Service](docs/terms.md)
- [Support and Issue Tracker](https://github.com/crypto-mma/scopelock/issues)
- License: MIT. See [`LICENSE`](LICENSE).
