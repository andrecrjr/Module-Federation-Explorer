import {
  asNode,
  findProperty,
  getIdentifierName,
  getLiteralString,
  getPropertyKey,
  nodeList
} from '../parser/astUtils';
import type { AstNode } from '../parser/astUtils';
import { getLinkedModule } from '../parser/moduleLinks';
import type { StaticScope } from '../parser/staticValues';
import { resolveStaticObject } from '../parser/staticValues';
import { resolveStringExpression } from '../parser/expressionResolver';
import type { ModuleFederationConfig, SharedDependency } from '../federation/types';

export function createConfig(configType: ModuleFederationConfig['configType']): ModuleFederationConfig {
  return {
    name: '',
    remotes: [],
    exposes: [],
    shared: [],
    provenance: 'static',
    detected: false,
    configType,
    configPath: ''
  };
}

/** Reads the options of a federation plugin, or records where they are when they cannot be read from source. */
export function extractPluginOptions(
  expression: AstNode | undefined,
  ast: AstNode,
  config: ModuleFederationConfig,
  scope: StaticScope = { ast }
): void {
  if (!expression) return;
  const options = resolveStaticObject(expression, ast, scope);
  const line = startLine(expression) ?? 1;
  if (!options) {
    config.unresolvedLine ??= line;
    return;
  }
  config.detected = true;
  const linked = getLinkedModule(ast);
  config.importedPaths = importedPaths(ast);
  const importedFrom = options.filePath !== linked?.filePath ? options.filePath : undefined;
  if (importedFrom) config.optionsPath = importedFrom;
  extractConfigFromOptions(options.object, config);
  const unread = unreadPart(options.object);
  if (!unread) return;
  // Lines of another file would be misleading, so those point to the plugin.
  config.unresolvedLine ??= (options.filePath === linked?.filePath && startLine(unread)) || line;
  // A wrapper that only forwards its parameters does not describe an application.
  if (!config.name && !config.remotes.length && !config.exposes.length) config.detected = false;
}

function startLine(node: AstNode): number | undefined {
  return (node.loc as { start: { line: number } } | undefined)?.start.line;
}

/** Finds the first part of the options that hides which remotes or modules an application declares. */
function unreadPart(options: AstNode): AstNode | undefined {
  const spread = (object: AstNode): AstNode | undefined =>
    nodeList(object.properties ?? object.elements).find(item => item.type === 'SpreadElement');
  for (const key of ['remotes', 'exposes']) {
    const value = asNode(findProperty(options, key)?.value);
    if (!value || value.type === 'Literal' || getIdentifierName(value) === 'undefined') continue;
    if (value.type !== 'ObjectExpression' && value.type !== 'ArrayExpression') return value;
    const unread = spread(value);
    if (unread) return unread;
  }
  return spread(options);
}

export function extractConfigFromOptions(options: unknown, config: ModuleFederationConfig): void {
  const name = getLiteralString(findProperty(options, 'name')?.value);
  if (name) config.name = name;

  const remotes = asNode(findProperty(options, 'remotes')?.value);
  if (remotes?.type === 'ObjectExpression') {
    for (const property of nodeList(remotes.properties)) {
      if (property.type !== 'Property') continue;
      const remoteName = getPropertyKey(property);
      if (!remoteName) continue;
      const remoteUrl = remoteAddress(property.value);
      if (!remoteUrl) continue;

      let finalName = getLiteralString(findProperty(property.value, 'name')?.value) ?? remoteName;
      let finalUrl = remoteUrl;
      if (/^promise\s/.test(remoteUrl)) finalUrl = '[DYNAMIC_URL]';
      else if (remoteUrl.includes('@') && !remoteUrl.startsWith('[') && !remoteUrl.startsWith('http')) {
        const parts = remoteUrl.split('@');
        if (parts.length === 2) [finalName, finalUrl] = parts;
      }

      config.remotes.push({
        name: finalName,
        ...(finalName !== remoteName ? { alias: remoteName } : {}),
        url: finalUrl,
        folder: remoteName,
        remoteEntry: finalUrl,
        packageManager: '',
        configType: config.configType
      });
    }
  }

  if (remotes?.type === 'ArrayExpression') {
    for (const element of nodeList(remotes.elements)) config.remotes.push(...extractListedRemote(element, config));
  }

  const exposes = asNode(findProperty(options, 'exposes')?.value);
  if (exposes?.type === 'ObjectExpression') {
    for (const property of nodeList(exposes.properties)) {
      const exposeName = getPropertyKey(property);
      const exposePath = exposedPath(property.value);
      if (property.type === 'Property' && exposeName && exposePath) {
        config.exposes.push({ name: exposeName, path: exposePath, remoteName: config.name });
      }
    }
  }

  if (exposes?.type === 'ArrayExpression') {
    for (const element of nodeList(exposes.elements)) {
      const listed = getLiteralString(element);
      if (listed) config.exposes.push({ name: listed, path: listed, remoteName: config.name });
    }
  }

  const shared = findProperty(options, 'shared')?.value;
  if (shared) config.shared = extractSharedDependencies(shared);
}

/** Local files that a configuration imports, directly or through other local files. */
export function importedPaths(ast: AstNode): string[] {
  const found = new Set<string>();
  const visit = (current: AstNode): void => {
    for (const imported of getLinkedModule(current)?.imports.values() ?? []) {
      const filePath = getLinkedModule(imported)?.filePath;
      if (!filePath || found.has(filePath)) continue;
      found.add(filePath);
      visit(imported);
    }
  };
  visit(ast);
  return [...found];
}

/** A remote is an address, a list of addresses, or an object whose address key depends on the bundler. */
function remoteAddress(value: unknown): string | undefined {
  const node = asNode(value);
  if (node?.type === 'ArrayExpression') return remoteAddress(nodeList(node.elements)[0]);
  if (node?.type !== 'ObjectExpression') return resolveStringExpression(node);
  const address = ['url', 'entry', 'external', 'remoteEntry'].map(key => findProperty(node, key)?.value).find(Boolean);
  return address ? remoteAddress(address) : undefined;
}

/** An exposed module is a path, a list whose last path is exported, or `{ import: path }`. */
function exposedPath(value: unknown): string | undefined {
  const node = asNode(value);
  if (node?.type === 'ObjectExpression') return exposedPath(findProperty(node, 'import')?.value);
  return resolveStringExpression(node?.type === 'ArrayExpression' ? nodeList(node.elements).pop() : node);
}

/**
 * Nx lists remotes as `'shop'`, resolved from the workspace, or as `['shop', 'https://...']`. The runtime and Umi
 * list objects with `name`, `entry`, and an optional alias.
 */
function extractListedRemote(element: AstNode, config: ModuleFederationConfig): ModuleFederationConfig['remotes'] {
  if (element.type === 'ObjectExpression') {
    const remote = getLiteralString(findProperty(element, 'name')?.value);
    if (!remote) return [];
    const alias = ['alias', 'aliasName'].map(key => getLiteralString(findProperty(element, key)?.value)).find(Boolean);
    const entry = remoteAddress(element) ?? '[DYNAMIC_URL]';
    return [
      {
        name: remote,
        ...(alias && alias !== remote ? { alias } : {}),
        url: entry,
        folder: remote,
        remoteEntry: entry,
        packageManager: '',
        configType: config.configType
      }
    ];
  }
  const tuple = element.type === 'ArrayExpression' ? nodeList(element.elements) : [element];
  const name = getLiteralString(tuple[0]);
  if (!name) return [];
  const url = (tuple[1] && resolveStringExpression(tuple[1])) || `[WORKSPACE: ${name}]`;
  return [{ name, url, folder: name, remoteEntry: url, packageManager: '', configType: config.configType }];
}

export function extractSharedDependencies(value: unknown): SharedDependency[] {
  const node = asNode(value);
  if (!node) return [];

  if (node.type === 'ArrayExpression') {
    return nodeList(node.elements).flatMap(element => {
      const name = getLiteralString(element);
      return name ? [{ name }] : element.type === 'ObjectExpression' ? extractSharedDependencies(element) : [];
    });
  }

  if (node.type === 'CallExpression') return [{ name: '[DYNAMIC_SHARED]' }];
  if (node.type !== 'ObjectExpression') return [];

  return nodeList(node.properties).flatMap(property => {
    if (property.type !== 'Property') return [];
    const name = getPropertyKey(property);
    if (!name) return [];
    const dependency: SharedDependency = { name };
    const options = asNode(property.value);
    if (options?.type !== 'ObjectExpression') return [dependency];

    for (const option of nodeList(options.properties)) {
      if (option.type !== 'Property') continue;
      const key = getPropertyKey(option);
      const literal = asNode(option.value);
      if (!key || !literal || literal.type !== 'Literal') continue;
      if (typeof literal.value === 'boolean' && ['singleton', 'eager', 'strictVersion'].includes(key)) {
        dependency[key as 'singleton' | 'eager' | 'strictVersion'] = literal.value;
      }
      if (typeof literal.value === 'string' && ['version', 'requiredVersion'].includes(key)) {
        dependency[key as 'version' | 'requiredVersion'] = literal.value;
      }
    }
    return [dependency];
  });
}
