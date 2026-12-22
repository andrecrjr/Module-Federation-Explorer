---
name: module-federation-explorer
description: Map a Module Federation system with mfx, across separate repositories or in a monorepo. Use before changing an exposed module, remote, or shared dependency, or to find which applications consume it.
---

# Module Federation Explorer

Use `mfx` to inspect a Module Federation workspace without starting its applications or executing its configuration files.

## Why use it

Federated applications often live in separate repositories, and each repository only knows about itself. Run `mfx` before changing an exposed module, a remote name, or a shared dependency, to find the applications that consume it. The report shows what source files declare, not what is deployed.

## Workflow

1. **Always start with a dry run:** add `--dry-run --json` to the command you intend to run, such as `mfx scan ../shell ../cart --dry-run --json`. It finds the applications but does not look for imports, and it starts nothing.
   - `ok: false` (exit code 1): fix `problems` and repeat. Do not trust a report from the same command.
   - `settings` and `roots`: confirm that these are the folders and applications the user means.
   - `unlinkedRemotes`: these applications are not in the scanned folders. Ask the user where their repositories are, then pass them too.
2. Run the same command without `--dry-run`. For the whole federation, use `mfx scan --json`; before changing an exposed module, use `mfx consumers cart/Button --json`.
   Use `roots`, `configurations`, `manifests`, `graph`, `moduleUsages`, and `diagnostics` from the JSON report as the workspace context.
3. For a specific folder, run `mfx scan ./path/to/app --json`.
   - Monorepo: run it once at the workspace root.
   - Polyrepo: pass every repository, as in `mfx scan ../shell ../cart --json`, so remotes are linked across them. A remote without `configPath` in `graph` belongs to a repository that was not passed.
4. To share a graph, run `mfx graph --format mermaid`.
   To let the user explore it in a browser, run `mfx serve` in the background and give them the printed URL. It runs until stopped; prefer `scan --json` for your own context.
5. If the workspace has an explicitly configured URL manifest and you need that runtime data, ask before fetching it, then run `mfx scan --allow-network --json`.

## Commands

| Command                                            | Use                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------- |
| `mfx scan [path...] --json`                        | Full report. Without `--json`, prints a short text summary.                     |
| `mfx graph [path...] --format json\|mermaid`       | Dependency graph only (default: `json`).                                        |
| `mfx serve [path...] --port N`                     | Graph page at `/`, JSON at `/api/report` and `/api/graph` (default port: 4870). |
| `mfx consumers <remote[/module]> [path...] --json` | Applications and source lines that use a remote or one exposed module.          |
| `mfx agent-skill`                                  | Prints this guide.                                                              |
| `mfx --help`                                       | Prints all options.                                                             |

`scan`, `graph`, `consumers`, and `serve` also accept `--dry-run`, `--config FILE`, and `--allow-network`.

## When a command fails

Exit code 0 means success, possibly with warnings. Exit code 1 means that the scan failed or the report contains error diagnostics; when a report was printed, it is still usable. Exit code 2 means invalid arguments. Errors go to stderr, so stdout stays parseable.

| Error                                                | What to do                                                                                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Exit code 2, such as `Unknown option`                | Correct the command using the table above or `mfx --help`.                                                                           |
| `ROOT_NOT_FOUND`                                     | Pass an existing directory, or fix `roots` in the configuration being used.                                                          |
| `NO_FEDERATION_FOUND`                                | The folder has no recognized federation config. Check the path, then see the next section.                                           |
| `SETTINGS_NOT_APPLIED`                               | The `--config` file has no entry for this workspace. Run from the right folder or fix the file.                                      |
| `UNKNOWN_TARGET`, `No remote or application matches` | Use one of the known names listed in the message.                                                                                    |
| `DYNAMIC_REMOTE_MODULE`                              | The file picks a remote module at runtime. Read that line; consumers are incomplete.                                                 |
| `SOURCE_UNREADABLE`                                  | A source file could not be parsed, so its remote modules are unknown.                                                                |
| `DIRECTORY_UNREADABLE`                               | That folder was skipped. Treat its contents as unknown and tell the user.                                                            |
| `CONFIG_PARSE_FAILED`                                | Fix the syntax of the file in `path`, or continue without it and say so.                                                             |
| `MANIFEST_LOAD_FAILED`, `MALFORMED_JSON`             | Check that the manifest exists and is valid JSON.                                                                                    |
| `possible-name-mismatch`                             | A remote was not linked but resembles a scanned application. Compare its URL with that application before treating them as the same. |
| `NETWORK_DISABLED`                                   | A URL manifest was skipped. Ask the user before adding `--allow-network`.                                                            |
| `Port ... is already in use`                         | Run `mfx serve --port 0` to pick a free port.                                                                                        |

If `mfx` itself seems broken after `--dry-run` and the table above, tell the user to run `mfx problem` for the support links. Do not open an issue for them unless they ask.

## When a value cannot be resolved

`mfx` never executes code, so values that only exist at runtime are reported, not guessed. For each case below, open the file yourself, read the value, and tell the user what stays unconfirmed. Never fill the gap with a guess, and never change the user's configuration just to make the report complete unless they ask.

| Sign                                                                     | Cause                                                                                                              | What to do                                                                                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `CONFIG_OPTIONS_UNRESOLVED`                                              | All or some options come from a package, a missing or broken file, a path alias, or code that must run.            | Read the file at that line and follow the import. The message says whether the application is missing or only incomplete. |
| `missing-config-name`                                                    | The name uses `new`, `replace()`, an environment variable, or similar.                                             | Work out the name from the source. Its remotes and exposed modules are still in `configurations`.                         |
| `[VAR: x]`, `[ENV: env.X]`, `[FUNC: x()]`, `[CONDITIONAL]`, `[EXPR]`     | The URL depends on a runtime value.                                                                                | Links by name are still valid. Ask the user for the deployed URL if you need it.                                          |
| An expected application is absent, with or without `NO_FEDERATION_FOUND` | Wrong folder, a skipped folder (`tests`, `dist`, hidden folders), or a package that creates the plugin internally. | Search the folder for `federation` in source and `package.json`, and read those files. File names do not matter.          |
| `DYNAMIC_REMOTE_MODULE`                                                  | `loadRemote` or `import()` receives a runtime value.                                                               | Read that line and report which modules it may load.                                                                      |
| `unconfirmed: undeclared-remote`                                         | Often the project's own config was not found.                                                                      | Look for it as described above before treating the usage as false.                                                        |
| An import is not listed                                                  | It may use a bundler or `tsconfig.json` alias.                                                                     | Search the source for the alias.                                                                                          |

## Reading the report

- Static configurations come from any JavaScript or TypeScript file that declares federation. `type` is `other` for the runtime API, Native Federation, Metro, esbuild, and Umi.
- Development, production, browser, and server files with the same name in one project are one configuration. A remote's `configSource` is the file that declares it, which can be application code. Values that depend on runtime state remain placeholders.
- `graph` is built from static configurations plus saved remote overrides and external remotes. Manifests stay separate and do not silently rewrite the graph.
- `roles` in `graph.nodes` tells whether an application is a `host` (consumes remotes), a `remote` (exposes modules or is consumed), or both. `type` holds one value only; use `roles`.
- `[WORKSPACE: name]` as a remote URL means Nx resolves that remote from the workspace; other bracketed values are unresolved expressions.
- Federation options imported from relative files are followed; `optionsPath` is the file that declares them.
- `moduleUsages` lists each source line that loads a remote module. An import counts only when it matches a remote declared by that application; `cart-utils` or `./cart` never match `cart`.
- `unconfirmed` marks a usage that may not be a remote. Open the file before relying on it: `same-name-package` (`package.json` has a package with that name), `module-not-exposed` (the scanned provider does not declare it), or `undeclared-remote` (the application does not declare that remote).
- In `consumers`, an empty `consumers` list does not prove that a module is unused. Check `sharedUsages`, `declaredOnly`, and `diagnostics`, and whether every consumer repository was scanned.
- `diagnostics` records config parse failures, manifest issues, skipped network sources, and graph warnings. Read diagnostics before drawing conclusions from missing nodes.
- A successful command can still contain warnings. A report with error diagnostics exits with status 1 but still prints the report.

## Safety and scope

- The scanner parses configuration source; it never imports or runs workspace JavaScript or TypeScript. Application source is parsed only to find remote modules.
- URL manifests are not fetched unless `--allow-network` is supplied.
- The CLI is read-only. It uses an optional user-local `mfx.json`, or the workspace's current `.vscode/mf-explorer*.json` settings.
- URL credentials and sensitive query values are shown as `REDACTED`.
- `mfx serve` listens on 127.0.0.1 only and is read-only.
- Missing roots (`ROOT_NOT_FOUND`) and unreadable folders (`DIRECTORY_UNREADABLE`) appear in `diagnostics`; `mfx graph` prints diagnostics to stderr.
- Use the VS Code extension when you need the tree UI, graph webview, onboarding, or integrated-terminal workflows.
