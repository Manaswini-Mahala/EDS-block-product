/* eslint-env node */
/* eslint import/extensions: ["error", { "js": "always", "mjs": "always" }] */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { discoverRuntime, inspectIntegrity, run } from './typecheck.mjs';

const options = {
  allowJs: true,
  checkJs: true,
  noEmit: true,
  strict: true,
  exactOptionalPropertyTypes: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  types: [],
};

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eds-typecheck-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    write(file, text) {
      const location = path.join(root, file);
      fs.mkdirSync(path.dirname(location), { recursive: true });
      fs.writeFileSync(location, text);
    },
  };
}

test('discovers new blocks and shared components without counting vendor or test infrastructure', (t) => {
  const { root, write } = fixture(t);
  [
    'blocks/new/new.js', 'scripts/components/card.mjs', 'components/shared/view.js',
    'scripts/aem.js', 'scripts/models/order.d.ts', 'test/helper.mjs',
    'scripts/node_modules/vendor/index.js',
  ].forEach((file) => write(file, 'export {};'));
  assert.deepEqual(discoverRuntime(root), [
    'blocks/new/new.js', 'components/shared/view.js', 'scripts/components/card.mjs',
  ]);
});

test('rejects production suppressions and declaration shadowing but allows domain models and strings', (t) => {
  const { root, write } = fixture(t);
  write('scripts/value.js', 'export const value = 1;');
  write('scripts/value.d.ts', 'export const value: number;');
  write('scripts/models/domain.d.ts', 'export interface Domain { id: string }');
  write('scripts/consumer.js', '/** @type {typeof import("./value.js")} */\nlet value;\nexport { value };');
  write('scripts/unsafe.js', '// @ts-nocheck\nexport const value = 1;');
  write('scripts/ignored.js', '// @ts-ignore\nexport const value = 1;');
  write('scripts/expected.js', '/* @ts-expect-error */\nexport const value = 1;');
  write('scripts/safe.js', 'export const text = "// @ts-ignore";\n// Documentation mentions @ts-nocheck.');
  const errors = inspectIntegrity(root, [
    ...discoverRuntime(root), 'scripts/models/domain.d.ts',
  ], options);
  assert(errors.some((error) => error.includes('value.js: declaration shadows')));
  assert(errors.some((error) => error.includes('consumer.js: ./value.js resolves')));
  ['unsafe.js', 'ignored.js', 'expected.js'].forEach((file) => {
    assert(errors.some((error) => error.includes(`${file}:1: production compiler suppression`)));
  });
  assert(!errors.some((error) => error.startsWith('scripts/safe.js:')));
  assert(!errors.some((error) => error.includes('models/domain')));
});

test('rejects weakened effective options, including individual strict overrides and noCheck', (t) => {
  const { root } = fixture(t);
  assert.deepEqual(inspectIntegrity(root, [], options), []);
  [
    { strict: false }, { checkJs: false }, { noEmit: false },
    { noImplicitAny: false }, { strictNullChecks: false },
    { noCheck: true }, { skipLibCheck: true },
  ].forEach((change) => {
    assert(inspectIntegrity(root, [], { ...options, ...change }).length > 0);
  });
});

test('keeps assessments separate and protects transitive identities even when counts stay equal', (t) => {
  const { root, write } = fixture(t);
  const config = {
    compilerOptions: {
      allowJs: true,
      checkJs: true,
      noEmit: true,
      strict: true,
      exactOptionalPropertyTypes: true,
      types: [],
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'Bundler',
    },
    include: ['scripts/entry.js'],
  };
  ['tsconfig.product-discovery.json', 'tsconfig.forms.json'].forEach((name) => {
    write(name, JSON.stringify(config));
  });
  write('tsconfig.json', '{"extends":"./tsconfig.product-discovery.json"}');
  write('scripts/entry.js', 'export { value } from "./shared.js";');
  write('scripts/shared.js', 'export const value = 1;');
  write('blocks/new/new.js', 'export default function decorate(block) { return block; }');
  const expected = ['scripts/entry.js', 'scripts/shared.js'];
  write('test/typecheck-baseline.json', JSON.stringify({
    'tsconfig.product-discovery.json': expected,
    'tsconfig.forms.json': expected,
  }));
  const output = [];
  assert.equal(run(root, 'check', (line) => output.push(line)), 0);
  assert(output.some((line) => line.includes('Scoped strict coverage: 2/3 (66.7%)')));
  assert(output.some((line) => line.includes('uncovered: blocks/new/new.js')));
  const assessment = [];
  assert.equal(run(root, 'assess', (line) => assessment.push(line)), 1);
  assert(assessment.some((line) => line.includes('owned runtime: 1')));
  assert(assessment.some((line) => line.includes('TS7006')));
  write('scripts/replacement.js', 'export const value = 2;');
  write('scripts/entry.js', 'export { value } from "./replacement.js";');
  const regression = [];
  assert.equal(run(root, 'check', (line) => regression.push(line)), 1);
  assert(regression.some((line) => line.includes('lost implementation coverage: scripts/shared.js')));
});
