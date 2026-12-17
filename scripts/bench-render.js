'use strict';

// Shared by bench.js (writer) and check.js (verifier) so the README table is
// rendered in exactly one way.
const START = '<!-- bench:summary:start -->';
const END = '<!-- bench:summary:end -->';

function renderSummaryTable(results) {
  const lines = ['| Metric | Baseline (unguarded writes) | ScopeLock |', '|---|---|---|'];
  for (const r of results.summary) lines.push(`| ${r.metric} | ${r.baseline} | ${r.scopelock} |`);
  return lines.join('\n');
}

module.exports = { START, END, renderSummaryTable };
