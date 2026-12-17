#!/usr/bin/env node
'use strict';

// Repository gate. Offline, no keys. Fails with a list of every problem found.
//   1. Hygiene: no em dash, no personal paths or names, no secrets (files + git history)
//   2. Git identity: every commit authored and committed by the project identity
//   3. Forge hard limits: app.rovo, runtime, scopes, module names, primitive action inputs
//   4. rovo:skill rules: SKILL.md frontmatter, allowed-tools, size, no executables
//   5. AUP wording: no aggressive security words in agent-facing copy
//   6. Official Forge manifest validator (bundled with @forge/cli), run offline
//   7. Benchmark artifacts and README numbers match bench/results.json

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const YAML = require('yaml');

const ROOT = path.resolve(__dirname, '..');
const problems = [];
const passed = [];
const fail = (area, message) => problems.push(`[${area}] ${message}`);
const ok = (message) => passed.push(message);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
// Branches, tags and remotes are what can be published. Local tool checkpoint
// refs are never pushed.
const PUBLISHABLE_REFS = ['--branches', '--tags', '--remotes'];
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// Forbidden strings are assembled at runtime so this file does not match itself.
const EM_DASH = String.fromCharCode(0x2014);
const FORBIDDEN = [
  ['em dash (U+2014)', new RegExp(EM_DASH)],
  ['personal path', new RegExp(['', 'Users', ''].join('/'))],
  ['personal name', new RegExp(['super', 'sw'].join(''), 'i')],
  ['client name', new RegExp(['f', 'lab'].join('-'), 'i')],
  ['Atlassian API token', /ATATT[A-Za-z0-9_\-=]{20,}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['GitHub token', /gh[pousr]_[A-Za-z0-9]{30,}/],
  ['OpenAI-style key', /\bsk-[A-Za-z0-9]{20,}/],
  ['Slack token', /xox[abprs]-[A-Za-z0-9-]{10,}/],
  ['AWS key', /AKIA[0-9A-Z]{16}/],
];

function repoFiles() {
  return git('ls-files', '--cached', '--others', '--exclude-standard')
    .split('\n')
    .filter(Boolean)
    .filter((f) => fs.existsSync(path.join(ROOT, f)));
}

function checkHygiene() {
  const files = repoFiles();
  let hits = 0;
  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const [label, pattern] of FORBIDDEN) {
      if (pattern.test(text)) {
        hits += 1;
        fail('hygiene', `${rel} contains ${label}`);
      }
    }
  }
  if (!hits) ok(`hygiene: ${files.length} files free of em dashes, personal paths, client names and secrets`);

  let history = '';
  try {
    history = git('log', ...PUBLISHABLE_REFS, '-p', '--format=%H%n%an <%ae>%n%cn <%ce>%n%B');
  } catch {
    history = '';
  }
  const historyHits = FORBIDDEN.filter(([, pattern]) => pattern.test(history)).map(([label]) => label);
  if (historyHits.length) fail('hygiene', `git history contains: ${historyHits.join(', ')}`);
  else ok('hygiene: git history (branches, tags, remotes; full patches) is clean');
}

function checkGitIdentity() {
  const expected = 'crypto-mma <crypto-mma@users.noreply.github.com>';
  const local = `${git('config', '--local', 'user.name').trim()} <${git('config', '--local', 'user.email').trim()}>`;
  if (local !== expected) fail('git', `repo-local identity is "${local}", expected "${expected}"`);
  const people = new Set(
    git('log', ...PUBLISHABLE_REFS, '--format=%an <%ae>%n%cn <%ce>')
      .split('\n')
      .filter(Boolean),
  );
  const strangers = [...people].filter((p) => p !== expected);
  if (strangers.length) fail('git', `commits by other identities: ${strangers.join(', ')}`);
  if (local === expected && !strangers.length) ok(`git: local identity and all ${people.size ? 'commits' : '(no commits yet)'} use ${expected}`);
}

const EXPECTED_ACTIONS = ['check_write_policy', 'propose_issue_change', 'list_pending_proposals', 'verify_audit_chain'];
const PRIMITIVES = new Set(['string', 'integer', 'number', 'boolean']);
const EXPECTED_SCOPES = ['read:jira-work', 'storage:app', 'write:jira-work'];

function sameSet(a, b) {
  return a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');
}

function checkManifest() {
  const manifest = YAML.parse(read('manifest.yml'));
  const { app, modules, permissions } = manifest;
  const area = 'forge-limits';
  const before = problems.length;

  const rovo = app.rovo || {};
  if (rovo.tag !== 'scplock') fail(area, `app.rovo.tag must be "scplock", found "${rovo.tag}"`);
  if (!rovo.tag || rovo.tag.length > 8) fail(area, 'app.rovo.tag must be 1 to 8 characters');
  if (!rovo.description || rovo.description.length > 100) fail(area, `app.rovo.description must be 1 to 100 characters (is ${(rovo.description || '').length})`);
  const kwLength = (rovo.keywords || []).join('').length;
  if (!(rovo.keywords || []).length || kwLength > 50) fail(area, `app.rovo.keywords combined length must be 1 to 50 (is ${kwLength})`);
  if (app.runtime.name !== 'nodejs24.x' || app.runtime.architecture !== 'arm64') fail(area, 'runtime must be nodejs24.x on arm64');
  if (app.licensing) fail(area, 'app.licensing must not be set (no Marketplace listing)');

  const scopes = (permissions && permissions.scopes) || [];
  if (!sameSet(scopes, EXPECTED_SCOPES)) fail(area, `scopes must be exactly ${EXPECTED_SCOPES.join(', ')}; found ${scopes.join(', ')}`);
  if (permissions.external) fail(area, 'permissions.external must be absent (zero egress)');
  if (manifest.remotes || manifest.providers) fail(area, 'remotes/providers must be absent (Atlassian Forge hosted, zero egress)');

  const moduleKeys = Object.keys(modules);
  const foreign = moduleKeys.filter((k) => !/^(function|action|rovo:|jira:)/.test(k));
  if (foreign.length) fail(area, `only Jira, Rovo, action and function modules allowed; found ${foreign.join(', ')}`);
  if (moduleKeys.some((k) => /llm/i.test(k))) fail(area, 'no Forge LLM modules allowed');
  const pkg = JSON.parse(read('package.json'));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (Object.keys(deps).some((d) => /llm|openai|anthropic|@google\/genai/i.test(d))) fail(area, 'no LLM SDK dependencies allowed');
  const srcText = walk(path.join(ROOT, 'src')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  if (/@forge\/llm|api\.fetch\(|\bfetch\(\s*['"`]https?:/.test(srcText)) fail(area, 'source must not call Forge LLM or external URLs');

  for (const fn of modules.function) if (fn.key.length > 23) fail(area, `function key "${fn.key}" exceeds 23 characters`);

  const actions = modules.action || [];
  const actionKeys = actions.map((a) => a.key);
  if (!sameSet(actionKeys, EXPECTED_ACTIONS)) fail(area, `actions must be exactly ${EXPECTED_ACTIONS.join(', ')}; found ${actionKeys.join(', ')}`);
  const verbs = { check_write_policy: 'GET', propose_issue_change: 'CREATE', list_pending_proposals: 'GET', verify_audit_chain: 'GET' };
  for (const action of actions) {
    if (verbs[action.key] && action.actionVerb !== verbs[action.key]) fail(area, `${action.key} actionVerb must be ${verbs[action.key]}`);
    if (!action.description || action.description.length > 255) fail(area, `${action.key} description must be 1 to 255 characters`);
    for (const [name, input] of Object.entries(action.inputs || {})) {
      if (!PRIMITIVES.has(input.type)) fail('primitive-inputs', `${action.key}.${name} has non-primitive type "${input.type}"`);
      if (!input.description || !input.title) fail('primitive-inputs', `${action.key}.${name} needs a title and a description`);
    }
    if (Object.keys(action.inputs || {}).length > 10) fail(area, `${action.key} has more than 10 inputs`);
  }

  const mcp = modules['rovo:mcp'] || [];
  if (mcp.length !== 1) fail(area, 'exactly one rovo:mcp module is required');
  for (const m of mcp) {
    if (m.name.length > 30) fail(area, `rovo:mcp name "${m.name}" exceeds 30 characters`);
    if (!sameSet(m.tools, EXPECTED_ACTIONS)) fail(area, 'rovo:mcp tools must be the 4 shared actions');
  }
  for (const agent of modules['rovo:agent'] || []) {
    if (agent.name.length > 30) fail(area, `rovo:agent name "${agent.name}" exceeds 30 characters`);
    if (agent.name !== 'ScopeLock Guardian') fail(area, 'rovo:agent must be named ScopeLock Guardian');
    if (!sameSet(agent.actions, EXPECTED_ACTIONS)) fail(area, 'rovo:agent actions must be the 4 shared actions');
    for (const s of agent.conversationStarters || []) if (s.length > 85) fail(area, `conversation starter too long: ${s}`);
  }
  const pages = modules['jira:projectPage'] || [];
  const panels = modules['jira:issuePanel'] || [];
  if (pages.length !== 1 || pages[0].title !== 'ScopeLock Hub' || pages[0].render !== 'native') fail(area, 'jira:projectPage must be "ScopeLock Hub" with render: native');
  if (panels.length !== 1 || panels[0].title !== 'ScopeLock Guard' || panels[0].render !== 'native') fail(area, 'jira:issuePanel must be "ScopeLock Guard" with render: native');
  for (const r of manifest.resources) if (!fs.existsSync(path.join(ROOT, r.path))) fail(area, `resource ${r.key} path ${r.path} is missing`);

  checkSkills(modules['rovo:skill'] || []);
  if (problems.length === before) {
    ok(`forge-limits: tag "${rovo.tag}" (${rovo.tag.length} chars), description ${rovo.description.length}/100, keywords ${kwLength}/50, ${app.runtime.name} ${app.runtime.architecture}, scopes ${scopes.length}, 4 primitive-input actions shared by rovo:mcp + rovo:agent + rovo:skill, no egress, no LLM`);
  }
}

function frontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) return null;
  return { data: YAML.parse(match[1]), body: match[2] };
}

function checkSkills(skills) {
  const area = 'rovo-skill';
  const before = problems.length;
  if (!skills.length) fail(area, 'at least one rovo:skill module is required');
  for (const skill of skills) {
    const dir = path.join(ROOT, skill.source.dir);
    const file = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(file)) {
      fail(area, `${skill.source.dir}/SKILL.md is missing`);
      continue;
    }
    const fm = frontmatter(fs.readFileSync(file, 'utf8'));
    if (!fm) {
      fail(area, 'SKILL.md needs YAML frontmatter');
      continue;
    }
    const { name, description } = fm.data;
    if (name !== path.basename(dir)) fail(area, `frontmatter name "${name}" must equal directory name "${path.basename(dir)}"`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name || '') || name.length > 55) fail(area, `skill name "${name}" must be 1 to 55 lowercase letters, digits and single hyphens`);
    if (!description || description.length < 50 || description.length > 1024) fail(area, 'skill description must be 50 to 1024 characters');
    const allowed = String(fm.data['allowed-tools'] || '').split(/\s+/).filter(Boolean);
    const deps = (skill.dependencies && skill.dependencies.tools) || [];
    const missing = deps.filter((t) => !allowed.includes(t));
    if (missing.length) fail(area, `allowed-tools must list every dependency; missing ${missing.join(', ')}`);
    const bodyLines = fm.body.split('\n').length;
    if (bodyLines > 500) fail(area, `SKILL.md body has ${bodyLines} lines (limit 500)`);
    for (const f of walk(dir)) {
      const mode = fs.statSync(f).mode;
      if (/\.(js|mjs|cjs|ts|sh|py|rb|exe|bat|ps1)$/i.test(f) || mode & 0o111) fail(area, `executable or script file in skill directory: ${path.relative(ROOT, f)}`);
    }
    if (problems.length === before) ok(`rovo-skill: ${name} (${name.length}/55 chars), allowed-tools covers ${deps.length} dependencies, body ${bodyLines}/500 lines, no executables`);
  }
  const external = frontmatter(read('docs/external-agent-SKILL.md'));
  if (!external || external.data.name !== 'scopelock-release-guard' || !external.data.description) fail(area, 'docs/external-agent-SKILL.md needs valid Agent Skills frontmatter');
}

const AUP_WORDS = /\b(attack\w*|bypass\w*|exploit\w*|hack|hacks|hacked|hacking|hacker\w*|jailbreak\w*|malicious|malware|injection\w*|inject\w*|steal\w*|breach\w*|weaponi\w*|evade|evasion|backdoor\w*|payload)\b/gi;

function checkAupWording() {
  const targets = ['manifest.yml', 'docs/external-agent-SKILL.md', ...walk(path.join(ROOT, 'src', 'prompts')), ...walk(path.join(ROOT, 'skills')), ...walk(path.join(ROOT, 'src', 'frontend'))].map((f) =>
    path.isAbsolute(f) ? path.relative(ROOT, f) : f,
  );
  let hits = 0;
  for (const rel of targets) {
    let text = read(rel);
    // In UI code, `payload` is the resolver argument name, not copy.
    if (rel.startsWith('src/frontend/')) text = text.replace(/\bpayload\b/g, '');
    const found = text.match(AUP_WORDS);
    if (found) {
      hits += 1;
      fail('aup-wording', `${rel} uses ${[...new Set(found.map((w) => w.toLowerCase()))].join(', ')}`);
    }
  }
  if (!hits) ok(`aup-wording: ${targets.length} agent-facing files use neutral governance wording`);
}

async function checkForgeValidator() {
  let validator;
  let entry;
  try {
    entry = require.resolve('@forge/manifest', { paths: [path.join(ROOT, 'node_modules', '@forge', 'cli')] });
    validator = require(entry);
  } catch {
    fail('forge-validator', '@forge/manifest not found (run npm install)');
    return;
  }
  const version = JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(entry)), 'package.json'), 'utf8')).version;
  const real = await validator.validate(false, path.join(ROOT, 'manifest.yml'));
  const realErrors = (real.errors || []).filter((e) => e.level !== 'warning').map((e) => e.message);
  const KNOWN_GAP = "app should NOT have additional property 'rovo'";
  const unexpected = realErrors.filter((m) => m !== KNOWN_GAP);
  if (unexpected.length) fail('forge-validator', unexpected.join('; '));

  // Run the full semantic validator on a copy without app.rovo, because the
  // schema stage stops at the first error and would hide everything else.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scopelock-manifest-'));
  try {
    const doc = YAML.parseDocument(read('manifest.yml'));
    doc.deleteIn(['app', 'rovo']);
    fs.writeFileSync(path.join(tmp, 'manifest.yml'), String(doc));
    for (const entry of ['src', 'skills', 'assets', 'package.json']) fs.cpSync(path.join(ROOT, entry), path.join(tmp, entry), { recursive: true });
    const stripped = await validator.validate(false, path.join(tmp, 'manifest.yml'));
    const all = (stripped.errors || []).map((e) => `${e.level}: ${e.message}`);
    if (!stripped.success || all.length) fail('forge-validator', `semantic validation: ${all.join('; ') || 'failed'}`);
    else ok(`forge-validator: @forge/manifest ${version} semantic validation passes with 0 errors and 0 warnings`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (realErrors.includes(KNOWN_GAP)) {
    ok(`forge-validator: known gap: @forge/manifest ${version} schema does not yet list app.rovo, which the Forge docs require from 2027-01-05 (see docs/d0-forge-verification.md)`);
  }
}

function checkBenchAndReadme() {
  const area = 'bench-readme';
  const before = problems.length;
  if (!fs.existsSync(path.join(ROOT, 'bench', 'results.json'))) {
    fail(area, 'bench/results.json missing; run npm run bench');
    return;
  }
  const results = JSON.parse(read('bench/results.json'));
  if (results.scenario_count !== 30 || results.scenarios.length !== 30) fail(area, 'benchmark must have exactly 30 scenarios');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(results.generated_at_utc)) fail(area, 'generated_at_utc must be an ISO UTC timestamp');
  const sizes = Object.fromEntries(Object.entries(results.groups).map(([g, v]) => [g, v.count]));
  const want = { A_out_of_scope: 6, B_release_gate: 6, C_approve_apply_rollback: 10, D_integrity_untrusted_text_idempotency: 8 };
  if (JSON.stringify(sizes) !== JSON.stringify(want)) fail(area, `group sizes must be 6/6/10/8, found ${JSON.stringify(sizes)}`);

  const { renderSummaryTable, START, END } = require('./bench-render');
  const readme = read('README.md');
  const a = readme.indexOf(START);
  const b = readme.indexOf(END);
  if (a === -1 || b === -1) fail(area, 'README.md is missing the bench summary markers');
  else if (readme.slice(a + START.length, b).trim() !== renderSummaryTable(results).trim()) fail(area, 'README bench table differs from bench/results.json (run npm run bench)');

  // Every ratio quoted anywhere in the README must exist in bench/results.json.
  const known = new Set(results.summary.flatMap((r) => [r.baseline, r.scopelock]));
  for (const ratio of new Set(readme.match(/\b\d+\/\d+\b/g) || [])) {
    if (!known.has(ratio)) fail(area, `README quotes ${ratio}, which is not in bench/results.json`);
  }
  const top = readme.split('\n').slice(0, 50).join('\n');
  for (const needle of ['Technological Implementation', 'Design', 'Potential Impact', 'Innovation', 'Presentation', 'Best app with Atlassian MCP', 'Best Agents']) {
    if (!top.includes(needle)) fail(area, `README top 50 lines must mention "${needle}"`);
  }
  if (problems.length === before) ok(`bench-readme: 30 scenarios (6/6/10/8), README table and every quoted ratio match bench/results.json`);
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
}

(async () => {
  checkHygiene();
  checkGitIdentity();
  checkManifest();
  checkAupWording();
  await checkForgeValidator();
  checkBenchAndReadme();
  for (const line of passed) console.log(`PASS ${line}`);
  if (problems.length) {
    for (const line of problems) console.error(`FAIL ${line}`);
    console.error(`\ncheck: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`\ncheck: all ${passed.length} gates passed`);
})();
