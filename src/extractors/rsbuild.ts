import type { AstNode } from '../parser/astUtils';
import { asNode, findProperty, getIdentifierName, getMemberName, getProgramBody, nodeList } from '../parser/astUtils';
import { createConfig, extractPluginOptions } from './shared';
import { extractConfigFromWebpack } from './webpack';
import { resolveConfigExpressionToObject } from './configObject';

export function extractConfigFromRSBuild(ast: AstNode, workspaceRoot: string) {
  const config = createConfig('rsbuild');
  const configObject = findConfigObject(ast);
  if (!configObject) return config;

  const moduleFederation = asNode(findProperty(configObject, 'moduleFederation')?.value);
  const options =
    moduleFederation?.type === 'ObjectExpression'
      ? asNode(findProperty(moduleFederation, 'options')?.value)
      : undefined;
  if (options) {
    extractPluginOptions(options, ast, config);
    return config;
  }

  const plugins = asNode(findProperty(configObject, 'plugins')?.value);
  const pluginNodes =
    plugins?.type === 'ArrayExpression'
      ? nodeList(plugins.elements)
      : plugins?.type === 'ObjectExpression'
        ? nodeList(plugins.properties)
            .map(property => asNode(property.value))
            .filter((item): item is AstNode => !!item)
        : [];
  for (const plugin of pluginNodes) {
    const callee = asNode(plugin.callee);
    const name = getIdentifierName(callee) || getMemberName(callee);
    if (
      plugin.type === 'CallExpression' &&
      name &&
      (name === 'pluginModuleFederation' ||
        name.toLowerCase().includes('modulefederation') ||
        name.toLowerCase() === 'mf')
    ) {
      extractPluginOptions(nodeList(plugin.arguments)[0], ast, config);
      break;
    }
  }
  // Rsbuild also accepts the Rspack plugin through `tools.rspack`.
  return config.detected || config.unresolvedLine ? config : extractConfigFromWebpack(ast, workspaceRoot, 'rsbuild');
}

function findConfigObject(ast: AstNode): AstNode | undefined {
  for (const statement of getProgramBody(ast)) {
    const expression =
      statement.type === 'ExportDefaultDeclaration' ? statement.declaration : asNode(statement.expression)?.right;
    const resolved = resolveConfigExpressionToObject(expression, ast);
    if (resolved) return resolved;
  }
  return undefined;
}
