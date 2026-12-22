import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { parseConfigFile } from '../../parser/parseConfigFile';
import type { FederationDiscoveryDependencies } from '../../federation/configFileRegistry';

export function createVscodeDiscoveryDependencies(): FederationDiscoveryDependencies {
  return {
    findFiles: async (rootPath, pattern, excludePattern) => {
      const files = await vscode.workspace.findFiles(new vscode.RelativePattern(rootPath, pattern), excludePattern);
      return files.map(file => file.fsPath);
    },
    readText: filePath => fs.readFile(filePath, 'utf8'),
    parseConfigFile
  };
}
