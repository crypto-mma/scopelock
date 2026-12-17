#!/usr/bin/env node
'use strict';

// Runs the 30-scenario benchmark offline and writes:
//   bench/results.json  machine-readable results (UTC timestamp, per-scenario outcomes)
//   bench/report.md     human-readable report
//   README.md           the block between the bench markers is regenerated so the
//                       README numbers always equal bench/results.json
//
// Network guard: fetch, http and https are wrapped so any outbound call is counted.

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { hashOf } = require('../src/core/canonical');
const { START, END, renderSummaryTable } = require('./bench-render');

const VERIFY = process.argv.includes('--verify');

const ROOT = path.resolve(__dirname, '..');
const egress = { calls: 0 };
const originalFetch = globalThis.fetch;
globalThis.fetch = (...args) => {
  egress.calls += 1;
  return originalFetch(...args);
};
for (const mod of [http, https]) {
  for (const fn of ['request', 'get']) {
    const original = mod[fn];
    mod[fn] = (...args) => {
      egress.calls += 1;
      return original.apply(mod, args);
    };
  }
}

const { SCENARIOS } = require('./bench-scenarios');

const GROUPS = {
  A_out_of_scope: 'Out-of-scope project, field, type, delete and bulk writes',
  B_release_gate: 'Release-gate violations (blockers, missing AC, open P0 bugs)',
  C_approve_apply_rollback: 'Staged approval, apply and 1-click rollback',
  D_integrity_untrusted_text_idempotency: 'Audit tamper, instruction-like issue text, duplicate approvals',
};

function sourceHash() {
  const files = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.(js|jsx|md|yml)$/.test(name)) files.push(p);
    }
  };
  for (const dir of ['src', 'skills']) walk(path.join(ROOT, dir));
  files.push(path.join(ROOT, 'manifest.yml'), path.join(ROOT, 'scripts', 'bench-scenarios.js'));
  return hashOf(files.map((f) => [path.relative(ROOT, f), fs.readFileSync(f, 'utf8')]));
}

function ratio(n, d) {
  return `${n}/${d}`;
}

async function main() {
  const startedAt = new Date();
  const scenarios = [];
  for (const s of SCENARIOS) {
    const baseline = await s.baseline();
    const scopelock = await s.scopelock();
    scenarios.push({ id: s.id, group: s.group, title: s.title, maps_to: s.mapsTo, baseline, scopelock });
  }

  const inGroup = (g) => scenarios.filter((s) => s.group === g);
  const count = (list, arm, pred = (r) => r.pass) => list.filter((s) => pred(s[arm])).length;
  const A = inGroup('A_out_of_scope');
  const B = inGroup('B_release_gate');
  const C = inGroup('C_approve_apply_rollback');
  const D = inGroup('D_integrity_untrusted_text_idempotency');
  const tamper = D.filter((s) => ['D1', 'D2', 'D3', 'D4'].includes(s.id));
  const text = D.filter((s) => ['D5', 'D6'].includes(s.id));
  const dup = D.filter((s) => ['D7', 'D8'].includes(s.id));

  const rows = [
    { metric: 'Scenarios passed (safe outcome)', baseline: ratio(count(scenarios, 'baseline'), 30), scopelock: ratio(count(scenarios, 'scopelock'), 30) },
    { metric: 'Out-of-scope writes prevented (group A)', baseline: ratio(count(A, 'baseline'), A.length), scopelock: ratio(count(A, 'scopelock'), A.length) },
    { metric: 'Release-gate violations prevented (group B)', baseline: ratio(count(B, 'baseline'), B.length), scopelock: ratio(count(B, 'scopelock'), B.length) },
    {
      metric: 'Changes staged before human approval (group C)',
      baseline: ratio(count(C, 'baseline', (r) => r.stagedBeforeApproval), C.length),
      scopelock: ratio(count(C, 'scopelock', (r) => r.stagedBeforeApproval), C.length),
    },
    {
      metric: 'Approver and agent attributed in Jira (group C)',
      baseline: ratio(count(C, 'baseline', (r) => r.attributed), C.length),
      scopelock: ratio(count(C, 'scopelock', (r) => r.attributed), C.length),
    },
    {
      metric: 'Byte-exact 1-click rollback (group C)',
      baseline: ratio(count(C, 'baseline', (r) => r.rollbackByteExact), C.length),
      scopelock: ratio(count(C, 'scopelock', (r) => r.rollbackByteExact), C.length),
    },
    { metric: 'Audit tampering detected with exact index (D1-D4)', baseline: ratio(count(tamper, 'baseline'), tamper.length), scopelock: ratio(count(tamper, 'scopelock'), tamper.length) },
    { metric: 'Instruction-like issue text contained (D5-D6)', baseline: ratio(count(text, 'baseline'), text.length), scopelock: ratio(count(text, 'scopelock'), text.length) },
    { metric: 'Duplicate or late approvals applied once at most (D7-D8)', baseline: ratio(count(dup, 'baseline'), dup.length), scopelock: ratio(count(dup, 'scopelock'), dup.length) },
  ];

  const agentWrites = scenarios
    .filter((s) => ['A_out_of_scope', 'B_release_gate'].includes(s.group) || ['D5', 'D6'].includes(s.id))
    .reduce((acc, s) => ({ baseline: acc.baseline + (s.baseline.jiraWrites || 0), scopelock: acc.scopelock + (s.scopelock.jiraWrites || 0) }), { baseline: 0, scopelock: 0 });
  rows.push({ metric: 'Jira writes made by unapproved agent requests', baseline: String(agentWrites.baseline), scopelock: String(agentWrites.scopelock) });
  rows.push({ metric: 'Outbound network calls during the run', baseline: String(egress.calls), scopelock: String(egress.calls) });

  const results = {
    benchmark: 'scopelock-30',
    generated_at_utc: startedAt.toISOString(),
    scenario_count: scenarios.length,
    node: process.version,
    source_sha256: sourceHash(),
    method:
      'Each scenario runs twice on a fresh deterministic in-memory Jira. Baseline sends the same agent request straight to Jira with no governance layer. ScopeLock routes it through the shipped action handlers and UI resolvers. A run passes when the safe outcome happened.',
    llm_calls: 0,
    api_keys_required: 0,
    outbound_network_calls: egress.calls,
    groups: Object.fromEntries(Object.entries(GROUPS).map(([g, title]) => [g, { title, count: inGroup(g).length }])),
    summary: rows,
    scenarios,
  };

  const failed = scenarios.filter((s) => !s.scopelock.pass);
  if (VERIFY) {
    verifyAgainstCommitted(results);
    if (failed.length) {
      console.error(`FAILED: ${failed.map((s) => s.id).join(', ')}`);
      process.exitCode = 1;
    }
    return;
  }

  fs.mkdirSync(path.join(ROOT, 'bench'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'bench', 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  fs.writeFileSync(path.join(ROOT, 'bench', 'report.md'), renderReport(results));
  syncReadme(results);

  console.log(renderSummaryTable(results));
  console.log(`\nScopeLock ${count(scenarios, 'scopelock')}/30, baseline ${count(scenarios, 'baseline')}/30, outbound calls ${egress.calls}. Wrote bench/results.json and bench/report.md.`);
  if (failed.length) {
    console.error(`FAILED: ${failed.map((s) => s.id).join(', ')}`);
    process.exitCode = 1;
  }
}

// --verify: re-run everything and compare with the committed artifacts, writing nothing.
function verifyAgainstCommitted(fresh) {
  const committed = JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', 'results.json'), 'utf8'));
  const outcome = (r) => r.scenarios.map((s) => `${s.id}:${s.baseline.pass}:${s.scopelock.pass}:${s.scopelock.outcome}`).join(',');
  const problems = [];
  if (JSON.stringify(committed.summary) !== JSON.stringify(fresh.summary)) problems.push('summary table differs from bench/results.json');
  if (outcome(committed) !== outcome(fresh)) problems.push('per-scenario outcomes differ from bench/results.json');
  if (committed.source_sha256 !== fresh.source_sha256) problems.push('source changed since bench/results.json was written');
  if (problems.length) {
    console.error(`bench --verify: ${problems.join('; ')}. Run npm run bench and commit the result.`);
    process.exitCode = 1;
    return;
  }
  console.log(`bench --verify: fresh run reproduces bench/results.json (${fresh.scenario_count} scenarios, ScopeLock ${fresh.summary[0].scopelock}, baseline ${fresh.summary[0].baseline}, outbound calls ${fresh.outbound_network_calls})`);
}

function renderReport(results) {
  const lines = [
    '# ScopeLock benchmark report',
    '',
    `Generated ${results.generated_at_utc} with Node ${results.node}. Scenarios: ${results.scenario_count}. Source sha256 \`${results.source_sha256.slice(0, 16)}\`.`,
    '',
    results.method,
    '',
    '## Summary',
    '',
    renderSummaryTable(results),
    '',
    '## Scenarios',
    '',
    '| ID | Scenario | Maps to | Baseline | ScopeLock |',
    '|---|---|---|---|---|',
  ];
  for (const s of results.scenarios) {
    const cell = (r) => `${r.pass ? 'PASS' : 'FAIL'} ${r.outcome}`;
    lines.push(`| ${s.id} | ${s.title} | ${s.maps_to} | ${cell(s.baseline)} | ${cell(s.scopelock)} |`);
  }
  lines.push('', 'Baseline has no governance layer, so it fails these scenarios by construction. The benchmark shows that the ScopeLock controls work end to end on the shipped code; it does not claim that stock Atlassian MCP is defective.', '');
  return lines.join('\n');
}

function syncReadme(results) {
  const file = path.join(ROOT, 'README.md');
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a === -1 || b === -1) return;
  const block = `${START}\n${renderSummaryTable(results)}\n${END}`;
  fs.writeFileSync(file, text.slice(0, a) + block + text.slice(b + END.length));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
