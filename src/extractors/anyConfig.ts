import type { FederationConfigType, ModuleFederationConfig } from '../federation/types';
import { mergeFederationConfig } from '../federation/mergeConfigurations';
import type { AstNode } from '../parser/astUtils';
import {
  asNode,
  findProperty,
  getIdentifierName,
  getLiteralString,
  getMemberName,
  getPropertyKey,
  nodeList,
  walkAst
} from '../parser/astUtils';
import { getLinkedModule } from '../parser/moduleLinks';
import type { StaticScope } from '../parser/staticValues';
import {
  readStaticValue,
  resolveCalledFunction,
  resolveDefaultExport,
  resolveStaticObject
} from '../parser/staticValues';
import { createConfig, extractPluginOptions } from './shared';

/** Federation options found in a file, with the scope needed to read them. */
interface Declaration {
  options: AstNode;
  scope: StaticScope;
  /** Node.js plugins repeat the browser options, so they only count when there is no other plugin. */
  server?: boolean;
}

interface FederationNames {
  /** Local names of plugin classes, with their original name. */
  plugins: Map<string, string>;
  /** Local names of functions that receive federation options. */
  helpers: Set<string>;
  /** Local names from the federation runtime, with their original name. */
  runtime: Map<string, string>;
}

const PLUGIN_NAME = /^(?:Module|Universal|Node|Next)?FederationPlugin(?:V[12])?$/;
const PLUGIN_MODULE = /(?:FederationPlugin|\/nextjs-mf)$/;
const HELPER_NAME = /federation/i;
const FEDERATION_PACKAGE = /^(?![./]).*federation/i;
/** Packages whose helpers do not declare an application. */
const OTHER_PACKAGE = /runtime|storybook|rstest|dashboard|sdk|native-federation$/;
const RUNTIME_PACKAGE =
  /^@module-federation\/(?:.*\/)?runtime(?:-core|-tools)?(?:\/|$)|native-federation$|^@angular-architects\/module-federation$|^@nx\/.*mf$/;
const RUNTIME_MAPS = new Set(['initFederation', 'setManifest', 'setRemoteDefinitions']);
const OPTION_KEYS = ['name', 'remotes', 'exposes'];
const MAX_WRAPPERS = 3;

/**
 * Reads federation options from a file with any name: plugin classes, helper functions, plugin chains, local
 * wrappers, Umi's `mf` key, and remotes registered through the federation runtime.
 */
export function extractFederationConfig(
  ast: AstNode,
  _workspaceRoot = '',
  configType: FederationConfigType = inferConfigType(ast)
): ModuleFederationConfig {
  const names = federationNames(ast);
  const declarations = pluginDeclarations(ast, { ast }, names, 0);
  const umi = umiOptions(ast);
  if (umi) declarations.push(umi);

  const browser = declarations.filter(({ server }) => !server);
  const config = combine(browser, ast, configType);
  if (config.detected || declarations.length > browser.length) {
    return config.detected ? config : combine(declarations, ast, configType);
  }
  if (!names.runtime.size) return config;

  const runtime = runtimeConfig(ast, names);
  runtime.unresolvedLine ??= config.unresolvedLine;
  return runtime;
}

/** One file may configure several applications, or the same one for the browser and the server. */
function combine(
  declarations: readonly Declaration[],
  ast: AstNode,
  configType: FederationConfigType
): ModuleFederationConfig {
  const applications: ModuleFederationConfig[] = [];
  let unresolvedLine: number | undefined;
  let partialLine: number | undefined;
  for (const { options, scope } of declarations) {
    const config = createConfig(configType);
    extractPluginOptions(options, ast, config, scope);
    if (!config.detected) {
      unresolvedLine ??= config.unresolvedLine;
      continue;
    }
    partialLine ??= config.unresolvedLine;
    delete config.unresolvedLine;
    const same = applications.find(({ name }) => name === config.name || !name || !config.name);
    if (same) mergeFederationConfig(same, config);
    else applications.push(config);
  }
  const [first, ...others] = applications;
  if (!first) return { ...createConfig(configType), ...(unresolvedLine ? { unresolvedLine } : {}) };
  return {
    ...first,
    ...(partialLine ? { unresolvedLine: partialLine } : {}),
    ...(others.length ? { otherApplications: others } : {})
  };
}

function pluginDeclarations(root: unknown, scope: StaticScope, names: FederationNames, depth: number): Declaration[] {
  const declarations: Declaration[] = [];
  walkAst(root, node => {
    const args = nodeList(node.arguments);
    if (node.type === 'NewExpression') {
      const plugin = pluginName(node.callee, names);
      if (plugin && args[0]) declarations.push({ options: args[0], scope, server: isServerPlugin(plugin) });
      return;
    }
    if (node.type !== 'CallExpression') return;
    // Webpack chain: `config.plugin('mf').use(ModuleFederationPlugin, [{ ... }])`.
    const chained = getMemberName(node.callee) === 'use' ? pluginName(args[0], names) : undefined;
    if (chained) {
      const list = args[1] && readStaticValue(args[1], scope);
      const [options] = list?.type === 'ArrayExpression' ? nodeList(list.elements) : [];
      if (options) declarations.push({ options, scope, server: isServerPlugin(chained) });
      return;
    }
    const callee = getIdentifierName(node.callee) ?? getMemberName(node.callee);
    if (callee && names.helpers.has(callee)) {
      const options = helperOptions(args, scope);
      if (options) declarations.push({ options, scope });
      return;
    }
    if (depth >= MAX_WRAPPERS) return;
    const called = resolveCalledFunction(node, scope);
    if (!called) return;
    const calledNames = called.scope.ast === scope.ast ? names : federationNames(called.scope.ast);
    declarations.push(...pluginDeclarations(called.body, called.scope, calledNames, depth + 1));
  });
  return declarations;
}

/** Finds the argument with federation options; Metro receives them second and Modern.js nests them in `config`. */
function helperOptions(args: readonly AstNode[], scope: StaticScope): AstNode | undefined {
  let unreadable: AstNode | undefined;
  for (const argument of args) {
    const object = resolveStaticObject(argument, scope.ast, scope)?.object;
    if (!object) unreadable ??= argument;
    else if (OPTION_KEYS.some(key => findProperty(object, key))) return argument;
    else if (findProperty(object, 'config')) {
      return asNode(findProperty(argument, 'config')?.value) ?? asNode(findProperty(object, 'config')?.value);
    }
  }
  return unreadable;
}

function pluginName(callee: unknown, names: FederationNames): string | undefined {
  const name = getIdentifierName(callee) ?? getMemberName(callee);
  if (!name) return undefined;
  return names.plugins.get(name) ?? (PLUGIN_NAME.test(name) ? name : undefined);
}

function isServerPlugin(name: string): boolean {
  return /^(?:Universal|Node)/.test(name);
}

/** Umi enables federation with an `mf` key in its own configuration. */
function umiOptions(ast: AstNode): Declaration | undefined {
  const { directory, name } = fileParts(ast);
  if (!name.startsWith('.umirc.') && !(name.startsWith('config.') && directory === 'config')) return undefined;
  const object = resolveDefaultExport(ast)?.object;
  const options = asNode(findProperty(object, 'mf')?.value);
  return options && ['remotes', 'name'].some(key => findProperty(options, key))
    ? { options, scope: { ast } }
    : undefined;
}

function runtimeConfig(ast: AstNode, names: FederationNames): ModuleFederationConfig {
  const config = createConfig('other');
  const add = (options: AstNode): void => {
    const found = createConfig('other');
    extractPluginOptions(options, ast, found);
    config.unresolvedLine ??= found.unresolvedLine;
    if (!found.detected) return;
    config.detected = true;
    config.name ||= found.name;
    config.importedPaths = found.importedPaths;
    mergeFederationConfig(config, found);
  };
  walkAst(ast, node => {
    if (node.type !== 'CallExpression' && node.type !== 'NewExpression') return;
    const member = getMemberName(node.callee);
    const name = names.runtime.get(getIdentifierName(node.callee) ?? '') ?? member;
    const [first, second] = nodeList(node.arguments);
    if (!name || !first) return;
    const isImported = !member || names.runtime.has(getIdentifierName(asNode(node.callee)?.object) ?? '');
    if (isImported && ['init', 'createInstance', 'ModuleFederation'].includes(name)) add(first);
    else if (name === 'registerRemotes') add(withRemotes(first));
    else if (isImported && name === 'setRemoteDefinition' && second) {
      const key = getLiteralString(first);
      if (key) add(withRemotes({ type: 'ObjectExpression', properties: [property(key, second)] }));
    } else if (isImported && RUNTIME_MAPS.has(name) && getLiteralString(first) === undefined) {
      // A string is the address of a manifest file, which discovery reads by itself.
      add(resolveStaticObject(first, ast) ? withRemotes(first) : first);
    }
  });
  if (config.detected) config.runtime = true;
  return config;
}

function withRemotes(remotes: AstNode): AstNode {
  return { type: 'ObjectExpression', loc: remotes.loc, properties: [property('remotes', remotes)] };
}

function property(key: string, value: AstNode): AstNode {
  return { type: 'Property', key: { type: 'Literal', value: key }, value };
}

/** Lists names imported from federation packages, including renamed ones. */
function federationNames(ast: AstNode): FederationNames {
  const names: FederationNames = { plugins: new Map(), helpers: new Set(), runtime: new Map() };
  const add = (local: string | undefined, imported: string | undefined, source: string | undefined): void => {
    if (!local) return;
    const original = imported ?? (source && PLUGIN_MODULE.test(source) ? 'ModuleFederationPlugin' : undefined);
    if (original && PLUGIN_NAME.test(original)) names.plugins.set(local, original);
    else if (source && RUNTIME_PACKAGE.test(source)) names.runtime.set(local, imported ?? local);
    else if (source && FEDERATION_PACKAGE.test(source) && !OTHER_PACKAGE.test(source)) {
      if (!imported || HELPER_NAME.test(imported)) names.helpers.add(local);
    }
  };
  walkAst(ast, node => {
    if (node.type === 'ImportDeclaration') {
      for (const specifier of nodeList(node.specifiers)) {
        const imported = getIdentifierName(specifier.imported);
        add(getIdentifierName(specifier.local), imported, getLiteralString(node.source));
      }
    }
    if (node.type !== 'VariableDeclarator') return;
    const pattern = asNode(node.id);
    const source = loadedPackage(node.init);
    if (pattern?.type === 'ObjectPattern') {
      for (const entry of nodeList(pattern.properties)) {
        add(getIdentifierName(entry.value), getPropertyKey(entry), source);
      }
    } else {
      add(getIdentifierName(pattern), getMemberName(node.init), source);
    }
  });
  return names;
}

/** Package in `require('x')`, `require('x').member`, or `await import('x')`. */
function loadedPackage(expression: unknown): string | undefined {
  const node = asNode(expression);
  if (node?.type === 'MemberExpression') return loadedPackage(node.object);
  if (node?.type === 'AwaitExpression') return loadedPackage(node.argument);
  if (node?.type === 'ImportExpression') return getLiteralString(node.source);
  return node?.type === 'CallExpression' && getIdentifierName(node.callee) === 'require'
    ? getLiteralString(nodeList(node.arguments)[0])
    : undefined;
}

/** Finds the build tool from the file name and the packages it loads. */
function inferConfigType(ast: AstNode): FederationConfigType {
  const sources = [fileParts(ast).name];
  walkAst(ast, node => {
    const source = node.type === 'ImportDeclaration' ? getLiteralString(node.source) : loadedPackage(node);
    if (source && !/^\.{1,2}\//.test(source)) sources.push(source);
  });
  const uses = (pattern: RegExp): boolean => sources.some(source => pattern.test(source));
  if (uses(/^webpack(?:$|\/)|\/webpack$/)) return 'webpack';
  if (uses(/native-federation|esbuild|metro|^\.umirc|^config\./)) return 'other';
  if (uses(/rsbuild|rslib|rspress/)) return 'rsbuild';
  if (uses(/rspack|repack/)) return 'rspack';
  if (uses(/\bvite\b|rollup|rolldown/)) return 'vite';
  if (uses(/modern-js|^modern\./)) return 'modernjs';
  return 'webpack';
}

function fileParts(ast: AstNode): { directory: string; name: string } {
  const segments = (getLinkedModule(ast)?.filePath ?? '').split(/[\\/]/);
  return { name: segments.pop() ?? '', directory: segments.pop() ?? '' };
}
