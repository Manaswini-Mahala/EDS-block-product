/* eslint-env node */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const profiles = ['tsconfig.product-discovery.json', 'tsconfig.forms.json', 'tsconfig.json'];
const runtimeRoots = ['blocks', 'scripts', 'components'];
const javascript = /\.[cm]?js$/;
const declaration = /\.d\.[cm]?ts$/;
const strictFlags = [
  'noImplicitAny', 'strictNullChecks', 'strictFunctionTypes', 'strictBindCallApply',
  'strictPropertyInitialization', 'strictBuiltinIteratorReturn', 'noImplicitThis',
  'useUnknownInCatchVariables', 'alwaysStrict',
];
const relative = (root, file) => path.relative(root, file).split(path.sep).join('/');
const owned = (file) => runtimeRoots.some((directory) => file.startsWith(`${directory}/`))
  && file !== 'scripts/aem.js';

export function discoverRuntime(root) {
  const files = [];
  function visit(directory) {
    fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') return;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && javascript.test(file) && owned(relative(root, file))) {
        files.push(relative(root, file));
      }
    });
  }
  runtimeRoots.forEach((directory) => {
    const location = path.join(root, directory);
    if (fs.existsSync(location)) visit(location);
  });
  return files.sort();
}

export function inspectIntegrity(root, files, options) {
  const errors = [];
  ['allowJs', 'checkJs', 'noEmit', 'strict', 'exactOptionalPropertyTypes'].forEach((option) => {
    if (options[option] !== true) errors.push(`Required compiler option: ${option}=true`);
  });
  strictFlags.forEach((option) => {
    if (options[option] === false) errors.push(`Disabled strict compiler option: ${option}`);
  });
  ['skipLibCheck', 'skipDefaultLibCheck', 'noCheck'].forEach((option) => {
    if (options[option] === true) errors.push(`Checking bypass enabled: ${option}`);
  });
  const runtime = new Set(files.filter((file) => javascript.test(file)));
  const host = {
    ...ts.sys, fileExists: (file) => !declaration.test(file) && ts.sys.fileExists(file),
  };
  const cache = ts.createModuleResolutionCache(root, (file) => file, options);
  const implementationCache = ts.createModuleResolutionCache(root, (file) => file, options);
  files.forEach((file) => {
    const absolute = path.join(root, file);
    if (javascript.test(file)) {
      const sibling = absolute.replace(/\.([cm]?)js$/, '.d.$1ts');
      if (fs.existsSync(sibling)) errors.push(`${file}: declaration shadows implementation`);
    }
    const text = fs.readFileSync(absolute, 'utf8');
    const source = ts.createSourceFile(absolute, text, ts.ScriptTarget.Latest, true);
    const comments = new Map();
    const imports = new Set(ts.preProcessFile(text, true, true).importedFiles
      .map((entry) => entry.fileName));
    function visit(node) {
      [...(ts.getLeadingCommentRanges(text, node.pos) ?? []),
        ...(ts.getTrailingCommentRanges(text, node.end) ?? [])]
        .forEach((range) => comments.set(range.pos, range));
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)
        && ts.isStringLiteral(node.argument.literal)) imports.add(node.argument.literal.text);
      ts.forEachChild(node, visit);
      node.jsDoc?.forEach(visit);
    }
    visit(source);
    comments.forEach((range) => {
      if (/(?:^|\n)\s*(?:\/\/|\/\*+|\*)?\s*@ts-(?:ignore|nocheck|expect-error)\b/
        .test(text.slice(range.pos, range.end))) {
        const { line } = source.getLineAndCharacterOfPosition(range.pos);
        errors.push(`${file}:${line + 1}: production compiler suppression`);
      }
    });
    imports.forEach((specifier) => {
      const resolved = ts.resolveModuleName(specifier, absolute, options, ts.sys, cache)
        .resolvedModule;
      if (!resolved || !declaration.test(resolved.resolvedFileName)) return;
      const implementation = ts.resolveModuleName(
        specifier,
        absolute,
        options,
        host,
        implementationCache,
      ).resolvedModule;
      if (implementation && runtime.has(relative(root, implementation.resolvedFileName))) {
        errors.push(`${file}: ${specifier} resolves to a declaration instead of owned JavaScript`);
      }
    });
  });
  return errors;
}

function readProfile(root, name) {
  const filename = path.join(root, name);
  const read = ts.readConfigFile(filename, ts.sys.readFile);
  if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
  const config = ts.parseJsonConfigFileContent(read.config, ts.sys, root, undefined, filename);
  if (config.errors.length) {
    throw new Error(ts.formatDiagnostics(config.errors, {
      getCanonicalFileName: (file) => file,
      getCurrentDirectory: () => root,
      getNewLine: () => '\n',
    }));
  }
  return { name, ...config };
}

function reportDiagnostics(root, diagnostics, log) {
  const files = new Map();
  const codes = new Map();
  const layers = new Map();
  let ownedCount = 0;
  let vendorCount = 0;
  diagnostics.forEach((diagnostic) => {
    const file = diagnostic.file ? relative(root, diagnostic.file.fileName) : '(compiler)';
    files.set(file, (files.get(file) ?? 0) + 1);
    codes.set(diagnostic.code, (codes.get(diagnostic.code) ?? 0) + 1);
    if (owned(file) && javascript.test(file)) {
      ownedCount += 1;
      const parts = file.split('/');
      let [layer] = parts;
      if (layer === 'scripts') layer = parts.length > 2 ? parts[1] : 'initialization';
      layers.set(layer, (layers.get(layer) ?? 0) + 1);
    } else if (file === 'scripts/aem.js') vendorCount += 1;
  });
  log(`Diagnostics: ${diagnostics.length}; owned runtime: ${ownedCount}; vendored EDS: ${vendorCount}; other: ${diagnostics.length - ownedCount - vendorCount}`);
  if (!diagnostics.length) return;
  log(`Owned layers: ${[...layers].sort().map(([name, count]) => `${name}=${count}`).join(', ')}`);
  log(`Codes: ${[...codes].sort(([a], [b]) => a - b).map(([code, count]) => `TS${code}=${count}`).join(', ')}`);
  [...files].sort(([a], [b]) => a.localeCompare(b))
    .forEach(([file, count]) => log(`  ${file}: ${count}`));
  diagnostics.slice(0, 5).forEach((diagnostic) => {
    const location = diagnostic.file
      ? `${relative(root, diagnostic.file.fileName)}:${diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1}`
      : '(compiler)';
    log(`  ${location} TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`);
  });
}

export function run(root, mode = 'check', log = (line) => process.stdout.write(`${line}\n`)) {
  if (!['check', 'assess'].includes(mode)) throw new Error(`Unknown typecheck mode: ${mode}`);
  const files = discoverRuntime(root);
  const baseline = JSON.parse(fs.readFileSync(path.join(root, 'test', 'typecheck-baseline.json'), 'utf8'));
  const configs = profiles.map((name) => readProfile(root, name));
  const covered = new Set();
  const sources = new Set(files);
  const errors = new Set();
  let diagnosticCount = 0;
  configs.forEach((config) => {
    const program = ts.createProgram(config.fileNames, config.options);
    const included = program.getSourceFiles().map((source) => relative(root, source.fileName));
    const implementations = included.filter((file) => files.includes(file));
    implementations.forEach((file) => covered.add(file));
    included.filter((file) => owned(file) && declaration.test(file))
      .forEach((file) => sources.add(file));
    const expected = baseline[config.name === 'tsconfig.json' ? profiles[0] : config.name];
    if (!Array.isArray(expected) || expected.some((file) => typeof file !== 'string')) {
      throw new Error(`Invalid coverage baseline for ${config.name}`);
    }
    expected.filter((file) => !implementations.includes(file))
      .forEach((file) => errors.add(`${config.name}: lost implementation coverage: ${file}`));
    log(`${config.name}: ${implementations.length} owned implementations`);
    if (mode === 'check') {
      const diagnostics = ts.getPreEmitDiagnostics(program);
      diagnosticCount += diagnostics.length;
      reportDiagnostics(root, diagnostics, log);
    }
  });
  configs.forEach((config) => {
    inspectIntegrity(root, [...sources], config.options)
      .forEach((error) => errors.add(`${config.name}: ${error}`));
  });
  const uncovered = files.filter((file) => !covered.has(file));
  const percentage = files.length ? ((covered.size * 100) / files.length).toFixed(1) : '0.0';
  log(`Scoped strict coverage: ${covered.size}/${files.length} (${percentage}%); uncovered: ${uncovered.length}`);
  log('Coverage measures existing profile enrollment, not full-assessment participation.');
  uncovered.forEach((file) => log(`  uncovered: ${file}`));
  if (mode === 'assess') {
    const roots = [...new Set([...configs.flatMap((config) => config.fileNames),
      ...files.map((file) => path.join(root, file))])];
    const program = ts.createProgram(roots, configs[0].options);
    const diagnostics = ts.getPreEmitDiagnostics(program);
    diagnosticCount = diagnostics.length;
    log('Full assessment (separate from passing checks):');
    reportDiagnostics(root, diagnostics, log);
  }
  errors.forEach((error) => log(`Integrity error: ${error}`));
  return diagnosticCount || errors.size ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = run(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), process.argv[2]);
  } catch (error) {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  }
}
