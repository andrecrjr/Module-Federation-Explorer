import { parse } from '@typescript-eslint/parser';
import { asNode, getIdentifierName, getLiteralString, getMemberName, nodeList, walkAst } from '../parser/astUtils';
import type { AstNode } from '../parser/astUtils';
import type { ModuleFederationConfig } from './types';

export type ModuleReferenceKind = 'import' | 'dynamic-import' | 're-export' | 'require' | 'load-remote';

/** A module specifier found in application source, before it is known to belong to a remote. */
export interface ModuleReference {
  kind: ModuleReferenceKind;
  line: number;
  /** Complete specifier, or its leading static text when `dynamic` is set. */
  specifier: string;
  /** Part of the specifier is only known at runtime. */
  dynamic?: boolean;
  typeOnly?: boolean;
}

const REMOTE_LOADERS = new Set(['loadRemote', 'loadRemoteModule', 'importRemote']);

/** Reads module references from source text without executing it. Vue and Svelte files contribute their scripts. */
export function extractModuleReferences(content: string, filePath: string): ModuleReference[] {
  if (!/\.(vue|svelte)$/.test(filePath)) return readReferences(content, filePath);
  return [...content.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].flatMap(match => {
    const extension = match[1].match(/\blang=["']?(tsx|jsx)/)?.[1] ?? 'ts';
    const start = match.index! + match[0].indexOf('>') + 1;
    // Keep line numbers relative to the whole file.
    const padding = content.slice(0, start).replace(/[^\n]/g, '');
    return readReferences(padding + match[2], `${filePath}.${extension}`);
  });
}

function readReferences(content: string, filePath: string): ModuleReference[] {
  const ast = parse(content, {
    sourceType: 'module',
    ecmaVersion: 'latest',
    ecmaFeatures: { jsx: !/\.[cm]?ts$/.test(filePath) },
    filePath,
    loc: true,
    range: true
  });
  const references: ModuleReference[] = [];
  walkAst(ast, node => {
    const reference = referenceFromNode(node);
    if (reference) references.push({ ...reference, line: startLine(node) });
  });
  return references;
}

function referenceFromNode(node: AstNode): Omit<ModuleReference, 'line'> | undefined {
  switch (node.type) {
    case 'ImportDeclaration':
      return { kind: 'import', ...staticText(node.source), ...(node.importKind === 'type' ? { typeOnly: true } : {}) };
    case 'ExportNamedDeclaration':
    case 'ExportAllDeclaration':
      return node.source
        ? { kind: 're-export', ...staticText(node.source), ...(node.exportKind === 'type' ? { typeOnly: true } : {}) }
        : undefined;
    case 'ImportExpression':
      return { kind: 'dynamic-import', ...staticText(node.source) };
    case 'TSImportType': {
      const argument = asNode(node.source) ?? asNode(asNode(node.argument)?.literal);
      return { kind: 'import', ...staticText(argument), typeOnly: true };
    }
    case 'CallExpression': {
      const callee = asNode(node.callee);
      const name = getIdentifierName(callee) ?? getMemberName(callee);
      const [first] = nodeList(node.arguments);
      if (name === 'require' && callee?.type === 'Identifier') return { kind: 'require', ...staticText(first) };
      // Only loadRemote receives `remote/module`; other loaders use shapes that are reported as unresolved.
      if (name === 'loadRemote') return { kind: 'load-remote', ...staticText(first) };
      if (name && REMOTE_LOADERS.has(name)) return { kind: 'load-remote', specifier: '', dynamic: true };
      return undefined;
    }
    default:
      return undefined;
  }
}

function staticText(value: unknown): Pick<ModuleReference, 'specifier' | 'dynamic'> {
  const node = asNode(value);
  const literal = getLiteralString(node);
  if (literal !== undefined) return { specifier: literal };
  if (node?.type === 'TemplateLiteral') {
    const text = (asNode(nodeList(node.quasis)[0])?.value as { cooked?: unknown } | undefined)?.cooked;
    const specifier = typeof text === 'string' ? text : '';
    return nodeList(node.expressions).length ? { specifier, dynamic: true } : { specifier };
  }
  if (node?.type === 'BinaryExpression') return { specifier: staticText(node.left).specifier, dynamic: true };
  return { specifier: '', dynamic: true };
}

function startLine(node: AstNode): number {
  return (node.loc as { start: { line: number } }).start.line;
}

/** Names an application can use in source for a remote: its key in `remotes` and its federation name. */
export function remoteImportNames(remote: ModuleFederationConfig['remotes'][number]): string[] {
  return [...new Set([remote.alias ?? remote.name, remote.name])];
}

/** Finds the longest name that owns a specifier; `cart` owns `cart` and `cart/Button`, never `cart-utils`. */
export function matchRemoteName(specifier: string, names: Iterable<string>): string | undefined {
  let match: string | undefined;
  for (const name of names) {
    const owns = specifier === name || specifier.startsWith(`${name}/`);
    if (owns && name.length > (match?.length ?? 0)) match = name;
  }
  return match;
}

/** Converts `cart/Button` to the `./Button` form used in `exposes`; the remote alone is `.`. */
export function exposedModuleName(specifier: string, remoteName: string): string {
  const module = specifier.slice(remoteName.length + 1).replace(/^\.?\//, '');
  return module && module !== '.' ? `./${module}` : '.';
}
