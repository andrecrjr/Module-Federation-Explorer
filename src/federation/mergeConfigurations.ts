import type { ModuleFederationConfig } from './types';

/** Adds what `source` declares and `target` does not; values already in `target` win. */
export function mergeFederationConfig(target: ModuleFederationConfig, source: ModuleFederationConfig): void {
  target.name ||= source.name;
  addMissing(target.remotes, source.remotes, remote => remote.alias ?? remote.name);
  addMissing(target.exposes, source.exposes, expose => expose.name);
  addMissing(target.shared, source.shared, dependency => dependency.name);
  for (const expose of target.exposes) expose.remoteName = target.name;
}

function addMissing<T>(target: T[], source: readonly T[], key: (item: T) => string): void {
  const known = new Set(target.map(key));
  for (const item of source) {
    if (known.has(key(item))) continue;
    known.add(key(item));
    target.push(item);
  }
}
