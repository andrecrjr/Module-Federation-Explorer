/** Files that may declare federation outside the well-known configuration names. */
export const SOURCE_PATTERN = '**/*.{js,ts,mjs,mts,cjs,cts,jsx,tsx}';

const IGNORED_FOLDER =
  /(?:^|\/)(?:node_modules|dist|out|coverage|__tests__|__mocks__|__fixtures__|fixtures|tests?|e2e|cypress|\.[^/]+)\//;
const IGNORED_FILE =
  /\.(?:test|spec|e2e|stories|d|min)\.[a-z]+$|(?:^|\/)(?:rstest|jest|vitest|playwright|cypress)\.config\.[a-z]+$/;
/** Larger files are bundles, not configuration. */
const MAX_LENGTH = 512 * 1024;

/** Tests and build output repeat or imitate real configuration. */
export function isFederationCandidatePath(relativePath: string): boolean {
  return !IGNORED_FOLDER.test(relativePath) && !IGNORED_FILE.test(relativePath);
}

/** Cheap text check that avoids parsing files that cannot declare federation. */
export function mayDeclareFederation(filePath: string, content: string): boolean {
  if (content.length > MAX_LENGTH) return false;
  if (/federation|@nx\/[\w/-]*\bmf\b/i.test(content)) return true;
  return /(?:^|[\\/])(?:\.umirc|config[\\/]config)\.[a-z]+$/.test(filePath) && /\bmf\b/.test(content);
}

/** A file that visibly creates a plugin is worth reporting when it cannot be parsed. */
export function createsFederationPlugin(content: string): boolean {
  return /new\s+[\w.]*FederationPlugin\w*\s*\(/.test(content);
}
