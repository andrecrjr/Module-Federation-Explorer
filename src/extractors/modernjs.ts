import type { AstNode } from '../parser/astUtils';
import {
  asNode,
  findProperty,
  getIdentifierName,
  getMemberName,
  getProgramBody,
  nodeList,
  walkAst
} from '../parser/astUtils';
import { getLinkedModule } from '../parser/moduleLinks';
import { resolveDefaultExport, resolveStaticObject } from '../parser/staticValues';
import { extractFederationConfig } from './anyConfig';
import { createConfig, extractConfigFromOptions, extractPluginOptions, importedPaths } from './shared';

/** Reads the `createModuleFederationConfig` helper, or `moduleFederationPlugin` in `modern.config.*`. */
export function extractConfigFromModernJS(ast: AstNode, _workspaceRoot: string) {
  const config = createConfig('modernjs');
  for (const statement of getProgramBody(ast)) {
    const declaration = asNode(statement.declaration);
    if (
      statement.type === 'ExportDefaultDeclaration' &&
      declaration?.type === 'CallExpression' &&
      getIdentifierName(declaration.callee) === 'createModuleFederationConfig'
    ) {
      extractPluginOptions(nodeList(declaration.arguments)[0], ast, config);
    }
  }
  walkAst(ast, node => {
    if (node.type !== 'CallExpression' || config.detected) return;
    const callee = asNode(node.callee);
    if ((getIdentifierName(callee) ?? getMemberName(callee)) !== 'moduleFederationPlugin') return;
    // Without arguments the plugin reads `module-federation.config.*`, which discovery finds by itself.
    const [argument] = nodeList(node.arguments);
    const nested = resolveStaticObject(argument, ast)?.object;
    const property = nested && findProperty(nested, 'config');
    if (nested && !property) return;
    const original = asNode(findProperty(argument, 'config')?.value);
    extractPluginOptions(original ?? asNode(property?.value) ?? argument, ast, config);
  });
  return config;
}

/**
 * Reads `module-federation.config.*` files: either the `createModuleFederationConfig` helper or a plain
 * exported object, which Nx generates. Plain objects do not name their bundler, so discovery refines it.
 */
export function extractConfigFromModuleFederationFile(ast: AstNode, workspaceRoot: string) {
  const helperConfig = extractConfigFromModernJS(ast, workspaceRoot);
  if (helperConfig.detected || helperConfig.unresolvedLine) return helperConfig;

  const otherConfig = extractFederationConfig(ast, workspaceRoot);
  if (otherConfig.detected || otherConfig.unresolvedLine) return otherConfig;

  const config = createConfig('webpack');
  const options = resolveDefaultExport(ast);
  if (!options || !['remotes', 'exposes'].some(key => findProperty(options.object, key))) return config;
  config.detected = true;
  config.importedPaths = importedPaths(ast);
  if (options.filePath !== getLinkedModule(ast)?.filePath) config.optionsPath = options.filePath;
  extractConfigFromOptions(options.object, config);
  return config;
}
