#!/usr/bin/env node
'use strict';

// Offline type-check and runtime export check of the UI Kit screens against
// the installed @forge/react package, using the TypeScript compiler bundled
// inside @forge/cli. Catches wrong component names, type-only exports that do
// not exist at runtime (such as Grid in 12.6.2), wrong props, and JSX syntax errors.

const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');

let ts;
try {
  ts = require(require.resolve('typescript', { paths: [path.join(ROOT, 'node_modules', '@forge', 'cli')] }));
} catch {
  console.error('check-ui: typescript not found (install devDependencies with npm install)');
  process.exit(1);
}

const files = ['hub.jsx', 'panel.jsx', 'shared.jsx'].map((f) => path.join(ROOT, 'src', 'frontend', f));
const program = ts.createProgram(files, {
  allowJs: true,
  checkJs: true,
  noEmit: true,
  jsx: ts.JsxEmit.React,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Node10,
  target: ts.ScriptTarget.ES2022,
  esModuleInterop: true,
  skipLibCheck: true,
  strict: false,
  noImplicitAny: false,
  types: [],
});

const diagnostics = ts.getPreEmitDiagnostics(program).filter((d) => d.file && files.includes(path.resolve(d.file.fileName)));
const problems = [];
for (const d of diagnostics) {
  const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
  problems.push(`${path.relative(ROOT, d.file.fileName)}:${line + 1}:${character + 1} ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
}

// Verify every named import from @forge/react exists in the installed runtime exports.
const runtimeComponents = require(path.join(ROOT, 'node_modules', '@forge', 'react', 'out', 'components', 'index.js'));
const topIndexText = fs.readFileSync(path.join(ROOT, 'node_modules', '@forge', 'react', 'out', 'index.js'), 'utf8');
const topLevelExports = new Set(['xcss']);
for (const m of topIndexText.matchAll(/Object\.defineProperty\(exports,\s*["']([^"']+)["']/g)) {
  topLevelExports.add(m[1]);
}
const runtimeExports = new Set([...Object.keys(runtimeComponents), ...topLevelExports]);

let checkedImports = 0;
for (const file of files) {
  const source = program.getSourceFile(file);
  if (!source) continue;
  ts.forEachChild(source, (node) => {
    if (!ts.isImportDeclaration(node)) return;
    if (!ts.isStringLiteral(node.moduleSpecifier) || node.moduleSpecifier.text !== '@forge/react') return;
    const bindings = node.importClause && node.importClause.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) return;
    for (const el of bindings.elements) {
      checkedImports += 1;
      const imported = (el.propertyName || el.name).text;
      if (!runtimeExports.has(imported)) {
        problems.push(`${path.relative(ROOT, file)}: "${imported}" is not a runtime export of @forge/react`);
      }
    }
  });
}

if (problems.length) {
  for (const p of problems) console.error(p);
  console.error(`check-ui: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(
  `check-ui: ${files.length} UI Kit files type-check and ${checkedImports} @forge/react imports verified at runtime (TypeScript ${ts.version})`,
);
