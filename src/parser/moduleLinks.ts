import * as fs from 'fs/promises';
import * as path from 'path';
import type { AstNode } from './astUtils';
import { asNode, getIdentifierName, getLiteralString, nodeList, walkAst } from './astUtils';

const EXTENSIONS = ['js', 'ts', 'mjs', 'mts', 'cjs', 'cts', 'json'];

interface LinkedModule {
  filePath: string;
  /** Relative specifier to the parsed source of the imported file. */
  imports: Map<string, AstNode>;
}

const modules = new WeakMap<AstNode, LinkedModule>();

export function getLinkedModule(ast: AstNode): LinkedModule | undefined {
  return modules.get(ast);
}

/**
 * Parses the local files that a configuration imports so their values can be read as source. Packages, missing
 * files, and files with syntax errors stay unlinked; whatever depends on them remains unresolved.
 */
export async function linkLocalModules(
  ast: AstNode,
  filePath: string,
  parseSource: (content: string, filePath: string) => AstNode,
  loaded = new Map<string, AstNode>()
): Promise<void> {
  const imports = new Map<string, AstNode>();
  modules.set(ast, { filePath, imports });
  loaded.set(path.resolve(filePath), ast);
  for (const specifier of localSpecifiers(ast)) {
    const source = await readLocalModule(path.resolve(path.dirname(filePath), specifier));
    if (!source) continue;
    let imported = loaded.get(source.filePath);
    if (!imported) {
      try {
        const isJson = source.filePath.endsWith('.json');
        imported = isJson
          ? parseSource(`module.exports = ${source.content}`, `${source.filePath}.js`)
          : parseSource(source.content, source.filePath);
      } catch {
        continue;
      }
      await linkLocalModules(imported, source.filePath, parseSource, loaded);
    }
    imports.set(specifier, imported);
  }
}

function localSpecifiers(ast: AstNode): Set<string> {
  const specifiers = new Set<string>();
  walkAst(ast, node => {
    const isRequire = node.type === 'CallExpression' && getIdentifierName(node.callee) === 'require';
    const isImport = ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type);
    const specifier = getLiteralString(isRequire ? nodeList(node.arguments)[0] : isImport ? asNode(node.source) : null);
    if (specifier && /^\.{1,2}(\/|$)/.test(specifier)) specifiers.add(specifier);
  });
  return specifiers;
}

async function readLocalModule(target: string): Promise<{ filePath: string; content: string } | undefined> {
  const extension = path.extname(target).slice(1);
  const candidates = [
    ...(EXTENSIONS.includes(extension) ? [target] : []),
    // TypeScript sources may import `./file.js` when the file on disk is `./file.ts`.
    ...(/^[cm]?js$/.test(extension) ? [target.replace(/js$/, 'ts')] : []),
    ...EXTENSIONS.map(item => `${target}.${item}`),
    ...EXTENSIONS.map(item => path.join(target, `index.${item}`))
  ];
  for (const filePath of candidates) {
    try {
      return { filePath, content: await fs.readFile(filePath, 'utf8') };
    } catch {
      // Try the next file name.
    }
  }
  return undefined;
}
