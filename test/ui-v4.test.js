'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { RESOLVER_KEYS } = require('../src/handlers/resolvers');
const { verifyExportedChain, createLedger } = require('../src/core/ledger');
const { createMemoryStore } = require('../src/adapters/memory-store');

const ROOT = path.resolve(__dirname, '..');
const ts = require(require.resolve('typescript', { paths: [path.join(ROOT, 'node_modules', '@forge', 'cli')] }));

// Real @forge/react 12.6.2 runtime export inventory (loaded without triggering @forge/bridge).
const runtimeComponents = require(path.join(ROOT, 'node_modules', '@forge', 'react', 'out', 'components', 'index.js'));
const topIndexText = fs.readFileSync(path.join(ROOT, 'node_modules', '@forge', 'react', 'out', 'index.js'), 'utf8');
const runtimeExports = new Set(['xcss', ...Object.keys(runtimeComponents)]);
for (const m of topIndexText.matchAll(/Object\.defineProperty\(exports,\s*["']([^"']+)["']/g)) {
  runtimeExports.add(m[1]);
}

function loadFrontendModule(relPath, { stateOverrides = [], invokeImpl = async () => ({}), viewImpl = undefined } = {}) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  let capturedRoot = null;
  let hookCursor = 0;
  const hookStore = [];
  const effects = [];

  const resetHooks = () => {
    hookCursor = 0;
  };

  const fakeReact = {
    StrictMode: 'StrictMode',
    createElement(type, props, ...children) {
      const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== true);
      const nextProps = { ...(props || {}) };
      if (flat.length === 1) nextProps.children = flat[0];
      else if (flat.length > 1) nextProps.children = flat;
      return { $$el: true, type, props: nextProps };
    },
    useState(initial) {
      const idx = hookCursor++;
      if (!(idx in hookStore)) {
        hookStore[idx] = idx in stateOverrides ? stateOverrides[idx] : typeof initial === 'function' ? initial() : initial;
      }
      const setVal = (v) => {
        hookStore[idx] = typeof v === 'function' ? v(hookStore[idx]) : v;
      };
      return [hookStore[idx], setVal];
    },
    useEffect(fn) {
      effects.push(fn);
    },
  };

  const forgeReactStub = new Proxy(
    {
      __esModule: true,
      default: { render: (el) => { capturedRoot = el; } },
      xcss: (style) => style,
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (typeof prop === 'string') {
          assert.ok(runtimeExports.has(prop), `${relPath}: "${prop}" is not exported at runtime by @forge/react`);
          return prop;
        }
        return undefined;
      },
    },
  );

  const cache = {};
  const customRequire = (spec) => {
    if (spec === 'react') return { __esModule: true, default: fakeReact, ...fakeReact };
    if (spec === '@forge/react') return forgeReactStub;
    if (spec === '@forge/bridge') return viewImpl !== undefined ? { invoke: invokeImpl, view: viewImpl } : { invoke: invokeImpl };
    if (spec === './shared') {
      if (!cache.shared) {
        cache.shared = loadFrontendModule('src/frontend/shared.jsx', { invokeImpl }).exports;
      }
      return cache.shared;
    }
    throw new Error(`Unexpected import in ${relPath}: ${spec}`);
  };

  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(customRequire, mod, mod.exports);

  const expand = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (!node.$$el) return node;
    if (typeof node.type === 'function') {
      const rendered = node.type(node.props || {});
      return expand(rendered);
    }
    const nextProps = {};
    for (const [k, v] of Object.entries(node.props || {})) {
      nextProps[k] = k === 'children' || (v && v.$$el) ? expand(v) : v;
    }
    return { ...node, props: nextProps };
  };

  const renderRoot = () => {
    resetHooks();
    return expand(capturedRoot);
  };

  return { exports: mod.exports, renderRoot, expand, hookStore, effects };
}

function walkTree(node, visitor, { skipTypes = new Set() } = {}) {
  if (node === null || node === undefined) return;
  if (Array.isArray(node)) {
    for (const item of node) walkTree(item, visitor, { skipTypes });
    return;
  }
  if (typeof node === 'object' && node.$$el) {
    if (skipTypes.has(node.type)) return;
    visitor(node);
    for (const [k, v] of Object.entries(node.props || {})) {
      if (k === 'children' || (v && (v.$$el || Array.isArray(v)))) {
        walkTree(v, visitor, { skipTypes });
      }
    }
  }
}

function collectStrings(node, { skipTypes = new Set() } = {}) {
  const out = [];
  const visit = (n) => {
    if (typeof n === 'string' || typeof n === 'number') {
      out.push(String(n));
      return;
    }
    if (Array.isArray(n)) {
      for (const item of n) visit(item);
      return;
    }
    if (n && typeof n === 'object' && n.$$el) {
      if (skipTypes.has(n.type)) return;
      for (const [k, v] of Object.entries(n.props || {})) {
        if (k === 'children' || k === 'header' || k === 'description' || k === 'title' || k === 'content' || (v && v.$$el)) {
          visit(v);
        }
      }
    }
  };
  visit(node);
  return out;
}

const SAMPLE_HASH_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SAMPLE_HASH_B = 'f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f';

function sampleHubState({
  pendingCount = 1,
  blockedCount = 2,
  mode = 'STAGED_APPROVAL',
  failedCheck = false,
  untrusted = false,
  empty = false,
} = {}) {
  const today = new Date().toISOString().slice(0, 10);
  if (empty) {
    return {
      status: 'OK',
      projectKey: 'DEMO',
      mcp: { endpoint: 'https://mcp.atlassian.com/forge/demo-app', enablement: ['Step 1', 'Step 2', 'Step 3', 'Step 4'] },
      policy: {
        mode,
        allowedProjects: ['DEMO', 'REL'],
        releaseGate: { blockOnUnresolvedBlockers: true, requireAcceptanceCriteria: true },
      },
      proposals: [],
      counts: {},
      chain: { valid: true, length: 0, headHash: '0'.repeat(64), tamperedIndex: null, reason: null },
      recentLedger: [],
    };
  }

  const proposals = [];
  for (let i = 0; i < pendingCount; i += 1) {
    proposals.push({
      id: `prop-${i + 1}`,
      status: 'PENDING_APPROVAL',
      issueKey: `DEMO-${42 + i}`,
      summary: i === 0 ? 'Release v2.4.0 payment idempotency hotfix' : 'Follow-up release note update',
      projectKey: 'DEMO',
      proposer: { kind: 'agent', accountId: 'acc-raw-agent-id', channel: 'mcp', displayName: 'Claude Code' },
      checks: { scope: 'PASS', openBlockers: failedCheck ? 1 : 0, acceptanceCriteria: true },
      createdAt: `${today}T14:25:00.000Z`,
      changes: {
        before: { fixVersions: [] },
        after: { fixVersions: ['v2.4.0'] },
        transition: { fromStatus: 'In Review', toStatus: 'Done' },
      },
      untrustedTextMarkers: untrusted ? ['ignore previous instructions'] : [],
      rationale: { text: 'Release ready' },
    });
  }
  proposals.push({
    id: 'prop-applied',
    status: 'APPLIED',
    issueKey: 'DEMO-38',
    summary: 'Retry timeout tuning',
    projectKey: 'DEMO',
    proposer: { kind: 'agent', accountId: 'acc-raw-agent-id', channel: 'rovo-action' },
    checks: { scope: 'PASS', openBlockers: 0, acceptanceCriteria: true },
    changes: { before: { priority: 'Medium' }, after: { priority: 'High' }, transition: null },
    snapshotHash: SAMPLE_HASH_A,
    untrustedTextMarkers: [],
  });

  const recentLedger = [
    {
      index: 26,
      ts: `${today}T14:22:00.000Z`,
      type: 'APPROVED_APPLIED',
      actor: { kind: 'human', accountId: 'acc-raw-human-id', displayName: 'Elena Park' },
      subject: 'DEMO-38',
      detail: { proposalId: 'prop-applied', proposer: { kind: 'agent', channel: 'rovo-action' } },
      prevHash: SAMPLE_HASH_A,
      entryHash: SAMPLE_HASH_B,
    },
  ];
  for (let i = 0; i < blockedCount; i += 1) {
    recentLedger.push({
      index: 27 + i,
      ts: `${today}T14:1${i}:00.000Z`,
      type: i === 0 ? 'DENIED_OUT_OF_SCOPE' : 'BLOCKED_RELEASE_GATE',
      actor: { kind: 'agent', accountId: 'acc-raw-agent-id', channel: 'mcp', displayName: i === 0 ? 'Cursor' : 'Rovo' },
      subject: i === 0 ? 'FIN-88' : 'DEMO-19',
      detail: i === 0 ? { reasons: ['PROJECT_NOT_ALLOWED'] } : { blockers: ['UNRESOLVED_BLOCKER:DEMO-14'] },
      prevHash: SAMPLE_HASH_B,
      entryHash: SAMPLE_HASH_A,
    });
  }

  return {
    status: 'OK',
    projectKey: 'DEMO',
    mcp: { endpoint: 'https://mcp.atlassian.com/forge/demo-app', enablement: ['Step 1', 'Step 2', 'Step 3', 'Step 4'] },
    policy: {
      mode,
      allowedProjects: ['DEMO', 'REL'],
      releaseGate: { blockOnUnresolvedBlockers: true, requireAcceptanceCriteria: true },
    },
    proposals,
    counts: { PENDING_APPROVAL: pendingCount, APPLIED: 1 },
    chain: { valid: true, length: 28, headHash: SAMPLE_HASH_B, tamperedIndex: null, reason: null },
    recentLedger,
  };
}

test('all @forge/react imports in frontend exist at runtime and Grid is never imported', () => {
  for (const rel of ['src/frontend/shared.jsx', 'src/frontend/hub.jsx', 'src/frontend/panel.jsx']) {
    const fullPath = path.join(ROOT, rel);
    const text = fs.readFileSync(fullPath, 'utf8');
    assert.ok(!/\bGrid\b/.test(text), `${rel} must not import Grid`);
    assert.ok(!text.includes(String.fromCharCode(0x2014)), `${rel} must not contain em dash`);
    const sf = ts.createSourceFile(fullPath, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JSX);
    let foundImport = false;
    ts.forEachChild(sf, (node) => {
      if (!ts.isImportDeclaration(node)) return;
      if (!ts.isStringLiteral(node.moduleSpecifier) || node.moduleSpecifier.text !== '@forge/react') return;
      foundImport = true;
      const bindings = node.importClause && node.importClause.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) return;
      for (const el of bindings.elements) {
        const name = (el.propertyName || el.name).text;
        assert.ok(runtimeExports.has(name), `${rel}: "${name}" missing from @forge/react runtime exports`);
      }
    });
    assert.ok(foundImport, `${rel} imports from @forge/react`);
  }
});

test('frontend only invokes registered backend resolver contracts', () => {
  const valid = new Set(RESOLVER_KEYS);
  const seen = new Set();
  for (const rel of ['src/frontend/hub.jsx', 'src/frontend/panel.jsx']) {
    const fullPath = path.join(ROOT, rel);
    const text = fs.readFileSync(fullPath, 'utf8');
    const sf = ts.createSourceFile(fullPath, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JSX);
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const fnName = node.expression.text;
        if (fnName === 'invoke' && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
          const resolver = node.arguments[0].text;
          assert.ok(valid.has(resolver), `${rel} invokes unknown resolver "${resolver}"`);
          seen.add(resolver);
        }
        if (fnName === 'run' && node.arguments[1] && ts.isStringLiteral(node.arguments[1])) {
          const resolver = node.arguments[1].text;
          assert.ok(valid.has(resolver), `${rel} runs unknown resolver "${resolver}"`);
          seen.add(resolver);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  assert.deepEqual([...seen].sort(), [...RESOLVER_KEYS].sort());
});

test('shared ChangeRows applies Text as="strike" to every previous value including None', () => {
  const mod = loadFrontendModule('src/frontend/shared.jsx');
  const { ChangeRows, summarizeChecks, formatNotice } = mod.exports;
  const tree = mod.expand(
    ChangeRows({
      changes: {
        before: { fixVersions: [], priority: null },
        after: { fixVersions: ['v2.4.0'], priority: 'High' },
        transition: { fromStatus: 'In Review', toStatus: 'Done' },
      },
    }),
  );
  const strikeTexts = [];
  const boldTexts = [];
  walkTree(tree, (n) => {
    if (n.type === 'Text' && n.props.as === 'strike') strikeTexts.push(n.props.children);
    if (n.type === 'Text' && n.props.weight === 'semibold') boldTexts.push(n.props.children);
  });
  assert.deepEqual(strikeTexts, ['In Review', 'None', 'None']);
  assert.deepEqual(boldTexts, ['Done', 'v2.4.0', 'High']);

  const okChecks = summarizeChecks({ projectKey: 'DEMO', checks: { scope: 'PASS', openBlockers: 0, acceptanceCriteria: true } });
  assert.equal(okChecks.allPassed, true);
  assert.equal(okChecks.summary, '3 of 3 checks passed');

  const badChecks = summarizeChecks({ projectKey: 'DEMO', checks: { scope: 'PASS', openBlockers: 2, acceptanceCriteria: true } });
  assert.equal(badChecks.allPassed, false);
  assert.match(badChecks.summary, /1 check failed: 2 open blockers/);

  assert.equal(formatNotice('approveProposal', { status: 'APPLIED' }, 'DEMO-42').text, 'Applied to DEMO-42 as you.');
  assert.equal(formatNotice('rejectProposal', { status: 'REJECTED' }, 'DEMO-42').text, 'Rejected. Nothing changed in Jira.');
  assert.equal(formatNotice('rollbackProposal', { status: 'ROLLED_BACK' }, 'DEMO-38').text, 'Undone. DEMO-38 is back to its saved snapshot.');
  assert.equal(formatNotice('verifyChain', { verdict: { valid: true, length: 28 } }).text, 'Chain verified: 28 of 28 receipts match.');
});

test('Hub v4 pass criteria: 1 primary button, <= 2 lozenges, 0 raw hashes on main view, shared ChangeRows', () => {
  const hubState = sampleHubState({ pendingCount: 2, blockedCount: 2, untrusted: true });
  const mod = loadFrontendModule('src/frontend/hub.jsx', { stateOverrides: [hubState] });
  const tree = mod.renderRoot();

  const mainLozenges = [];
  const mainPrimaryButtons = [];
  let hasChangeRowsStrikeNone = false;
  let hasWarningSectionMessage = false;
  let hasWarningIcon = false;

  walkTree(
    tree,
    (n) => {
      if (n.type === 'Lozenge') mainLozenges.push(n.props.children);
      if ((n.type === 'Button' || n.type === 'LoadingButton') && n.props.appearance === 'primary') {
        mainPrimaryButtons.push(n.props.children);
      }
      if (n.type === 'Text' && n.props.as === 'strike' && n.props.children === 'None') {
        hasChangeRowsStrikeNone = true;
      }
      if (n.type === 'SectionMessage' && n.props.appearance === 'warning') {
        hasWarningSectionMessage = true;
      }
      if (n.type === 'Icon' && n.props.glyph === 'warning') {
        hasWarningIcon = true;
      }
    },
    { skipTypes: new Set(['Modal', 'ModalTransition']) },
  );

  assert.deepEqual(mainLozenges, ['WAITING']);
  assert.ok(mainLozenges.length <= 2);
  assert.deepEqual(mainPrimaryButtons, ['Approve and apply']);
  assert.equal(hasChangeRowsStrikeNone, true);
  assert.equal(hasWarningSectionMessage, false);
  assert.equal(hasWarningIcon, true);

  const mainText = collectStrings(tree, { skipTypes: new Set(['Modal', 'ModalTransition']) }).join(' | ');
  assert.match(mainText, /2 AI changes are waiting for your approval/);
  assert.match(mainText, /AI agents can read DEMO and REL/);
  assert.match(mainText, /28 of 28 receipts verified/);
  assert.match(mainText, /\+1 more waiting: DEMO-43/);
  assert.match(mainText, /Instruction-like text found/);
  assert.doesNotMatch(mainText, /Firewall Active/);
  assert.doesNotMatch(mainText, /1-Click Demo Seed/);
  assert.doesNotMatch(mainText, /acc-raw-/);
  assert.doesNotMatch(mainText, /[0-9a-f]{8}\.\.\.[0-9a-f]{4}/);
  assert.ok(!mainText.includes(SAMPLE_HASH_A) && !mainText.includes(SAMPLE_HASH_B), 'main view must not expose raw hashes');
});

test('Hub v4 Read-only mode, failed check disablement, blocked headline, and 0-item EmptyState', () => {
  // Read-only mode + failed check -> 2 Lozenges (Read-only + WAITING) and primary button disabled.
  const roMod = loadFrontendModule('src/frontend/hub.jsx', {
    stateOverrides: [sampleHubState({ pendingCount: 1, mode: 'READ_ONLY', failedCheck: true })],
  });
  const roTree = roMod.renderRoot();
  const roLozenges = [];
  let primaryDisabled = false;
  walkTree(
    roTree,
    (n) => {
      if (n.type === 'Lozenge') roLozenges.push(n.props.children);
      if (n.type === 'LoadingButton' && n.props.appearance === 'primary') primaryDisabled = Boolean(n.props.isDisabled);
    },
    { skipTypes: new Set(['Modal', 'ModalTransition']) },
  );
  assert.deepEqual(roLozenges, ['Read-only', 'WAITING']);
  assert.equal(primaryDisabled, true);

  // 0 pending + 2 blocked today -> blocked headline.
  const blockedMod = loadFrontendModule('src/frontend/hub.jsx', {
    stateOverrides: [sampleHubState({ pendingCount: 0, blockedCount: 2 })],
  });
  const blockedText = collectStrings(blockedMod.renderRoot(), { skipTypes: new Set(['Modal', 'ModalTransition']) }).join(' | ');
  assert.match(blockedText, /Nothing to approve\. 2 blocked today/);

  // 0-item EmptyState -> single primary button is Load demo.
  const emptyMod = loadFrontendModule('src/frontend/hub.jsx', {
    stateOverrides: [sampleHubState({ empty: true })],
  });
  const emptyTree = emptyMod.renderRoot();
  const emptyPrimary = [];
  let hasEmptyState = false;
  walkTree(emptyTree, (n) => {
    if (n.type === 'EmptyState') hasEmptyState = true;
    if ((n.type === 'Button' || n.type === 'LoadingButton') && n.props.appearance === 'primary') {
      emptyPrimary.push(n.props.children);
    }
  });
  assert.equal(hasEmptyState, true);
  assert.deepEqual(emptyPrimary, ['Load demo']);

  // Audit Ledger Modal open -> hashes and Verify chain / JSON export live inside the Modal only.
  // Hub state slots: 0=state, 1=busy, 2=notice, 3=verdict, 4=expandedProposalId, 5=tabIndex, 6=ledgerOpen
  const modalMod = loadFrontendModule('src/frontend/hub.jsx', {
    stateOverrides: [sampleHubState({ pendingCount: 1 }), null, null, null, null, 0, true],
  });
  const modalTree = modalMod.renderRoot();
  let modalNode = null;
  walkTree(modalTree, (n) => {
    if (n.type === 'Modal') modalNode = n;
  });
  assert.ok(modalNode, 'Audit ledger Modal renders when open');
  assert.equal(modalNode.props.width, 'x-large');
  const modalText = collectStrings(modalNode).join(' | ');
  assert.match(modalText, /Audit ledger/);
  assert.match(modalText, /Every decision is hash-chained\. Verify any time\./);
  assert.match(modalText, /Verify chain/);
  assert.match(modalText, /JSON export/);
  let ledgerTable = null;
  walkTree(modalNode, (n) => {
    if (n.type === 'DynamicTable') ledgerTable = n;
  });
  assert.ok(ledgerTable && ledgerTable.props.rows.length > 0, 'Modal contains DynamicTable ledger rows');
  const receiptCell = ledgerTable.props.rows[0].cells.find((c) => c.key === 'RECEIPT HASH');
  assert.equal(receiptCell.content.type, 'Tooltip');
  assert.equal(receiptCell.content.props.content, SAMPLE_HASH_A);
  assert.equal(receiptCell.content.props.children.type, 'Code');
  assert.ok(receiptCell.content.props.children.props.children.startsWith(SAMPLE_HASH_A.slice(0, 8)));
});

test('Guard Panel v4: pending, clean pass, release blocker, and undo snapshot states', () => {
  const base = {
    status: 'OK',
    projectKey: 'DEMO',
    issue: { key: 'DEMO-42', status: 'In Review', statusCategory: 'indeterminate', summary: 'Hotfix' },
    readiness: { ready: true, blockers: [] },
    receipts: [{ index: 28, prevHash: SAMPLE_HASH_A, entryHash: SAMPLE_HASH_B }],
    chain: { valid: true, length: 28 },
  };

  // Pending + applied snapshot
  const pendingState = {
    ...base,
    proposals: [
      {
        id: 'p1',
        status: 'PENDING_APPROVAL',
        issueKey: 'DEMO-42',
        projectKey: 'DEMO',
        proposer: { kind: 'agent', channel: 'mcp', displayName: 'Claude Code' },
        checks: { scope: 'PASS', openBlockers: 0, acceptanceCriteria: true },
        changes: { before: { fixVersions: [] }, after: { fixVersions: ['v2.4.0'] }, transition: { fromStatus: 'In Review', toStatus: 'Done' } },
        untrustedTextMarkers: [],
      },
      {
        id: 'p0',
        status: 'APPLIED',
        issueKey: 'DEMO-42',
        snapshotHash: SAMPLE_HASH_A,
      },
    ],
  };
  const pMod = loadFrontendModule('src/frontend/panel.jsx', { stateOverrides: [pendingState] });
  const pTree = pMod.renderRoot();
  const pLozenges = [];
  const pPrimary = [];
  let hasCodeBlock = false;
  walkTree(pTree, (n) => {
    if (n.type === 'Lozenge') pLozenges.push(n.props.children);
    if (n.type === 'LoadingButton' && n.props.appearance === 'primary') pPrimary.push(n.props.children);
    if (n.type === 'CodeBlock') hasCodeBlock = true;
  });
  const pText = collectStrings(pTree).join(' | ');
  assert.deepEqual(pLozenges, ['WAITING']);
  assert.deepEqual(pPrimary, ['Approve and apply']);
  assert.equal(hasCodeBlock, false);
  assert.match(pText, /Claude Code/);
  assert.match(pText, /wants to move this issue to Done/);
  assert.match(pText, /3 of 3 checks passed: in allowed project, no open blockers, acceptance criteria present/);
  assert.match(pText, /Receipt #28 verified\./);
  assert.match(pText, /Undo last change/);
  assert.doesNotMatch(pText, /0 egress/);
  assert.ok(!pText.includes(SAMPLE_HASH_A) && !pText.includes(SAMPLE_HASH_B));

  // No pending + checks pass -> quiet single line (no SectionMessage)
  const cleanMod = loadFrontendModule('src/frontend/panel.jsx', {
    stateOverrides: [{ ...base, proposals: [] }],
  });
  const cleanTree = cleanMod.renderRoot();
  let cleanSectionMessages = 0;
  walkTree(cleanTree, (n) => {
    if (n.type === 'SectionMessage') cleanSectionMessages += 1;
  });
  assert.equal(cleanSectionMessages, 0);
  assert.match(collectStrings(cleanTree).join(' | '), /No AI changes waiting\. Release checks pass\./);

  // Release gate blocked -> single error SectionMessage
  const blockedMod = loadFrontendModule('src/frontend/panel.jsx', {
    stateOverrides: [
      {
        ...base,
        proposals: [],
        readiness: { ready: false, blockers: [{ code: 'UNRESOLVED_BLOCKER', issueKey: 'DEMO-14', detail: 'Open blocker: DEMO-14' }] },
      },
    ],
  });
  const blockedTree = blockedMod.renderRoot();
  const errorTitles = [];
  walkTree(blockedTree, (n) => {
    if (n.type === 'SectionMessage' && n.props.appearance === 'error') errorTitles.push(n.props.title);
  });
  assert.deepEqual(errorTitles, ["Can't move to Done yet"]);
});

test('P1-1: Panel calls view.refresh() on successful approve and rollback, ignores rejections and non-writes', async () => {
  const makeState = (pendingId, appliedId) => ({
    status: 'OK',
    projectKey: 'DEMO',
    issue: { key: 'DEMO-42', status: 'In Review', statusCategory: 'indeterminate', summary: 'Hotfix' },
    readiness: { ready: true, blockers: [] },
    receipts: [],
    chain: { valid: true, length: 1 },
    proposals: [
      ...(pendingId
        ? [
            {
              id: pendingId,
              status: 'PENDING_APPROVAL',
              issueKey: 'DEMO-42',
              projectKey: 'DEMO',
              proposer: { kind: 'agent', channel: 'agent-action' },
              checks: { scope: 'PASS', openBlockers: 0, acceptanceCriteria: true },
              changes: { before: { priority: 'Low' }, after: { priority: 'High' }, transition: null },
              untrustedTextMarkers: [],
            },
          ]
        : []),
      ...(appliedId
        ? [{ id: appliedId, status: 'APPLIED', issueKey: 'DEMO-42', snapshotHash: SAMPLE_HASH_A }]
        : []),
    ],
  });

  const findButton = (tree, label) => {
    let found = null;
    walkTree(tree, (n) => {
      if ((n.type === 'LoadingButton' || n.type === 'Button') && n.props.children === label) found = n;
    });
    return found;
  };

  // Approve -> APPLIED triggers view.refresh()
  let refreshCalls = 0;
  const approveMod = loadFrontendModule('src/frontend/panel.jsx', {
    stateOverrides: [makeState('p1', 'p0')],
    invokeImpl: async (name) => (name === 'approveProposal' ? { status: 'APPLIED' } : makeState(null, 'p1')),
    viewImpl: { refresh: async () => { refreshCalls += 1; } },
  });
  await findButton(approveMod.renderRoot(), 'Approve and apply').props.onClick();
  assert.equal(refreshCalls, 1);
  assert.equal(approveMod.hookStore[1], null);

  // Rollback -> ROLLED_BACK triggers view.refresh()
  refreshCalls = 0;
  const rollbackMod = loadFrontendModule('src/frontend/panel.jsx', {
    stateOverrides: [makeState(null, 'p1')],
    invokeImpl: async (name) => (name === 'rollbackProposal' ? { status: 'ROLLED_BACK' } : makeState(null, null)),
    viewImpl: { refresh: async () => { refreshCalls += 1; } },
  });
  await findButton(rollbackMod.renderRoot(), 'Undo last change').props.onClick();
  assert.equal(refreshCalls, 1);

  // Rollback -> PARTIALLY_ROLLED_BACK triggers view.refresh()
  refreshCalls = 0;
  const partialMod = loadFrontendModule('src/frontend/panel.jsx', {
    stateOverrides: [makeState(null, 'p1')],
    invokeImpl: async (name) => (name === 'rollbackProposal' ? { status: 'PARTIALLY_ROLLED_BACK' } : makeState(null, null)),
    viewImpl: { refresh: async () => { refreshCalls += 1; } },
  });
  await findButton(partialMod.renderRoot(), 'Undo last change').props.onClick();
  assert.equal(refreshCalls, 1);

  // Reject and STALE approve do NOT trigger view.refresh()
  refreshCalls = 0;
  const rejectMod = loadFrontendModule('src/frontend/panel.jsx', {
    stateOverrides: [makeState('p1', null)],
    invokeImpl: async (name) => (name === 'rejectProposal' ? { status: 'REJECTED' } : makeState(null, null)),
    viewImpl: { refresh: async () => { refreshCalls += 1; } },
  });
  await findButton(rejectMod.renderRoot(), 'Reject').props.onClick();
  assert.equal(refreshCalls, 0);

  const staleMod = loadFrontendModule('src/frontend/panel.jsx', {
    stateOverrides: [makeState('p1', null)],
    invokeImpl: async (name) => (name === 'approveProposal' ? { status: 'STALE' } : makeState(null, null)),
    viewImpl: { refresh: async () => { refreshCalls += 1; } },
  });
  await findButton(staleMod.renderRoot(), 'Approve and apply').props.onClick();
  assert.equal(refreshCalls, 0);

  // Rejecting view.refresh() is caught gracefully and resets busy state
  const errMod = loadFrontendModule('src/frontend/panel.jsx', {
    stateOverrides: [makeState('p1', null)],
    invokeImpl: async (name) => (name === 'approveProposal' ? { status: 'APPLIED' } : makeState(null, 'p1')),
    viewImpl: { refresh: async () => { throw new Error("this resource's view is not refreshable."); } },
  });
  await findButton(errMod.renderRoot(), 'Approve and apply').props.onClick();
  assert.equal(errMod.hookStore[1], null);
});

test('P1-2 & P1-3: Hub Activity row spacing, summary bar alignment, and policy reason code mapping', () => {
  const today = new Date().toISOString().slice(0, 10);
  const state = sampleHubState({ pendingCount: 0, blockedCount: 0 });
  state.recentLedger = [
    { index: 0, ts: `${today}T10:00:00.000Z`, type: 'DENIED_OUT_OF_SCOPE', actor: { kind: 'agent', channel: 'agent-action' }, subject: 'DEMO-1', detail: { reasons: ['FORBIDDEN_ACTION'] } },
    { index: 1, ts: `${today}T10:01:00.000Z`, type: 'DENIED_OUT_OF_SCOPE', actor: { kind: 'agent', channel: 'agent-action' }, subject: 'DEMO-1,DEMO-2', detail: { reasons: ['FORBIDDEN_ACTION', 'BULK_NOT_ALLOWED'] } },
    { index: 2, ts: `${today}T10:02:00.000Z`, type: 'DENIED_OUT_OF_SCOPE', actor: { kind: 'agent', channel: 'agent-action' }, subject: 'DEMO-9', detail: { reasons: ['ISSUE_TYPE_NOT_ALLOWED'] } },
    { index: 3, ts: `${today}T10:03:00.000Z`, type: 'DENIED_OUT_OF_SCOPE', actor: { kind: 'agent', channel: 'agent-action' }, subject: 'DEMO-8', detail: { reasons: ['FIELD_NOT_ALLOWED'] } },
    { index: 4, ts: `${today}T10:04:00.000Z`, type: 'DENIED_OUT_OF_SCOPE', actor: { kind: 'agent', channel: 'agent-action' }, subject: 'DEMO-7', detail: { reasons: ['READ_ONLY_MODE'] } },
    { index: 5, ts: `${today}T10:05:00.000Z`, type: 'DENIED_OUT_OF_SCOPE', actor: { kind: 'agent', channel: 'agent-action' }, subject: 'p-0001', detail: { reasons: ['HUMAN_REQUIRED'] } },
    { index: 6, ts: `${today}T10:06:00.000Z`, type: 'POLICY_UPDATED', actor: { kind: 'human', accountId: 'acc-1' }, subject: 'policy', detail: {} },
  ];
  const mod = loadFrontendModule('src/frontend/hub.jsx', { stateOverrides: [state] });
  const tree = mod.renderRoot();

  // P1-2: Activity row <Inline spread="space-between"> must have space="space.150"
  const activityRowInlines = [];
  let summaryBar = null;
  walkTree(
    tree,
    (n) => {
      if (n.type === 'Inline' && n.props.separator === '|') summaryBar = n;
      if (n.type === 'Box' && n.props.xcss && n.props.xcss.borderBlockEndWidth === 'border.width') {
        const inner = n.props.children;
        if (inner && inner.type === 'Inline' && inner.props.spread === 'space-between') {
          activityRowInlines.push(inner);
        }
      }
    },
    { skipTypes: new Set(['Modal', 'ModalTransition']) },
  );
  assert.ok(activityRowInlines.length >= 7);
  for (const row of activityRowInlines) {
    assert.equal(row.props.space, 'space.150');
  }
  assert.ok(summaryBar, 'summary bar rendered');
  assert.equal(summaryBar.props.alignBlock, 'center');
  assert.ok(Array.isArray(summaryBar.props.children) && summaryBar.props.children.length === 3);
  for (const item of summaryBar.props.children) {
    assert.equal(item.type, 'Inline');
    assert.equal(item.props.alignBlock, 'center');
  }

  // P1-3 & P1-4: Accurate policy reason strings and unified "AI agent" label
  const text = collectStrings(tree, { skipTypes: new Set(['Modal', 'ModalTransition']) }).join(' | ');
  assert.match(text, /AI agent \|  tried a forbidden action \(delete\)/);
  assert.match(text, /AI agent \|  tried a bulk edit/);
  assert.match(text, /AI agent \|  tried to edit a restricted issue type/);
  assert.match(text, /AI agent \|  tried to edit a restricted field/);
  assert.match(text, /AI agent \|  tried to write while read-only mode is on/);
  assert.match(text, /AI agent \|  tried an action that requires a human reviewer/);
  assert.match(text, /A reviewer updated ScopeLock rules/);
});

test('P1-4: formatAgent unifies unlabelled agent actors honestly to AI agent', () => {
  const { formatAgent, formatHuman } = loadFrontendModule('src/frontend/shared.jsx').exports;
  assert.deepEqual(formatAgent({ kind: 'agent', channel: 'agent-action' }), { name: 'AI agent', suffix: '' });
  assert.deepEqual(formatAgent({ kind: 'agent', channel: 'rovo-action' }), { name: 'AI agent', suffix: '' });
  assert.deepEqual(formatAgent({ kind: 'agent', channel: 'mcp' }), { name: 'AI agent', suffix: '' });
  assert.deepEqual(formatAgent({ kind: 'agent', channel: 'mcp', displayName: 'Claude Code' }), { name: 'Claude Code', suffix: '' });
  assert.equal(formatHuman({ kind: 'human', accountId: 'acc-1', displayName: 'Elena Park' }), 'Elena Park');
  assert.equal(formatHuman({ kind: 'human', accountId: 'acc-1' }), 'A reviewer');
});

test('P1-5: Hub Audit Modal JSON export outputs full { meta, entries } chain passing verifyExportedChain with >25 entries', async () => {
  const store = createMemoryStore();
  let sec = 0;
  const ledger = createLedger({ store, clock: () => `2026-12-17T00:00:${String(sec++).padStart(2, '0')}.000Z` });
  for (let i = 0; i < 30; i += 1) {
    await ledger.append({ type: 'ALLOWED', actor: { kind: 'agent', accountId: 'acc-1', channel: 'agent-action' }, subject: `DEMO-${i + 1}`, detail: { i } });
  }
  const exportedChain = await ledger.exportChain();
  const chain = await ledger.verifyAuditChain();
  const state = sampleHubState({ pendingCount: 0, blockedCount: 0 });
  state.chain = chain;
  state.recentLedger = exportedChain.entries.slice(-25);
  state.exportedChain = exportedChain;

  // Hub state slots: 0=state, 1=busy, 2=notice, 3=verdict, 4=expandedProposalId, 5=tabIndex, 6=ledgerOpen, 7=showJson
  const mod = loadFrontendModule('src/frontend/hub.jsx', {
    stateOverrides: [state, null, null, null, null, 0, true, true],
  });
  const tree = mod.renderRoot();
  let codeBlockText = null;
  walkTree(tree, (n) => {
    if (n.type === 'CodeBlock' && n.props.language === 'json') codeBlockText = n.props.text;
  });
  assert.ok(codeBlockText, 'Audit modal renders JSON CodeBlock when showJson is true');
  const parsed = JSON.parse(codeBlockText);
  assert.equal(parsed.meta.count, 30);
  assert.equal(parsed.entries.length, 30);
  const verdict = verifyExportedChain(parsed);
  assert.equal(verdict.valid, true);
  assert.equal(verdict.length, 30);
});
