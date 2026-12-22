import type { AstNode } from '../parser/astUtils';
import type { ModuleFederationConfig } from '../federation/types';
import { extractFederationConfig } from './anyConfig';

export function extractConfigFromWebpack(
  ast: AstNode,
  workspaceRoot: string,
  configType: ModuleFederationConfig['configType'] = 'webpack'
): ModuleFederationConfig {
  return extractFederationConfig(ast, workspaceRoot, configType);
}
