import type { Dirent } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { WorkspaceFileDiscovery } from '../../app/ports';

// Supports the glob forms used by discovery: one name, a list of names, or a list of extensions.
function matcherForPattern(pattern: string): (name: string) => boolean {
  const alternatives = pattern.match(/\{([^{}]+)\}/)?.[1];
  const segments = pattern.split('/');
  const names = new Set(
    (alternatives ? alternatives.split(',') : [segments[segments.length - 1] || pattern]).map(name => name.trim())
  );
  return pattern.endsWith(`*.{${alternatives}}`)
    ? name => names.has(name.slice(name.lastIndexOf('.') + 1))
    : name => names.has(name);
}

/** Recursive Node scanner used by the CLI; it never evaluates workspace files. */
export class NodeWorkspaceFileDiscovery implements WorkspaceFileDiscovery {
  /** Directories skipped because they could not be read, keyed by path. */
  readonly unreadableDirectories = new Map<string, unknown>();
  /** One instance serves one scan, so each folder is listed once. */
  private readonly fileLists = new Map<string, Promise<string[]>>();

  async findFiles(rootPath: string, pattern: string, excludePattern: string): Promise<string[]> {
    const root = path.resolve(rootPath);
    const matches = matcherForPattern(pattern);
    const excludeNodeModules = excludePattern.includes('node_modules');
    const listKey = `${excludeNodeModules}:${root}`;
    let files = this.fileLists.get(listKey);
    if (!files) this.fileLists.set(listKey, (files = this.listFiles(root, excludeNodeModules)));
    return (await files).filter(filePath => matches(path.basename(filePath)));
  }

  private async listFiles(root: string, excludeNodeModules: boolean): Promise<string[]> {
    const found: string[] = [];
    const visit = async (directory: string): Promise<void> => {
      let entries: Dirent[];
      try {
        entries = await fs.readdir(directory, { withFileTypes: true });
      } catch (error) {
        this.unreadableDirectories.set(directory, error);
        return;
      }
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (entry.name === '.git' || (excludeNodeModules && entry.name === 'node_modules')) continue;
          await visit(path.join(directory, entry.name));
        } else if (entry.isFile()) {
          found.push(path.join(directory, entry.name));
        }
      }
    };
    await visit(root);
    return found.sort();
  }
}
