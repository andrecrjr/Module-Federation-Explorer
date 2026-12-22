# Module Federation Explorer — Agent Guide

This guide keeps coding agents aligned with the current architecture. Read it before changing source files.

## Read first

1. [`docs/architecture.md`](docs/architecture.md) for runtime flow, ownership, and dependency direction.
2. [`docs/contributing.md`](docs/contributing.md) for development commands and contribution workflow.
3. [`README.md`](README.md) for user-visible behavior and supported configuration files.
4. The relevant tests beside the code being changed.

Repository shell instructions live in `/home/andrecrjr/.codex/RTK.md` in this environment. Prefix shell commands with `rtk`.

## Project role

Purpose: show the whole federation, mainly across separate repositories, so AI agents and developers know who depends on what before changing code. Building, running, or orchestrating projects is the job of Nx and similar tools. The primary product is `mfx`, a Node.js CLI that gives AI agents context about Module Federation workspaces. The VS Code extension remains supported and published over the same core; do not break or remove its workflows. Put new analysis in the shared core and expose it through the CLI first. Both statically inspect supported federation configuration files and share the manifest parser, saved remote hydration, and graph generator. The extension owns the tree, webview, onboarding, and integrated-terminal workflows; `mfx` owns read-only scans and AI-friendly reports.

Core constraints:

- TypeScript is strict; use explicit types, `unknown`, and type guards. Avoid `any`.
- Configuration files are parsed as source. Never execute arbitrary workspace configuration code.
- Keep application workflows testable without VS Code by depending on ports from `src/app/ports.ts`.
- Keep VS Code and Node APIs inside composition, adapters, and UI-boundary modules.
- Prefer existing dependencies and patterns. Do not add a package for small utility logic.
- Every command, watcher, webview panel/listener, timer, and terminal lifecycle listener must have clear `ExtensionContext.subscriptions` ownership.

## Current architecture

```text
src/index.ts
  └─ src/app/compositionRoot.ts
       ├─ ExplorerApplication          application workflows and orchestration
       ├─ ExplorerStore                loaded snapshot and UI state
       ├─ UnifiedModuleFederationProvider  VS Code tree + drag/drop adapter
       ├─ command registration          explorer / roots / remotes / graph
       ├─ file watchers and lifecycle   reload + terminal cleanup + onboarding
       └─ Node and VS Code adapters     ports, persistence, dialogs, terminals

src/cli.ts
  └─ src/cli/run.ts                    mfx argument handling and composition
       ├─ server.ts                    `mfx serve`: loopback-only, read-only HTTP server
       ├─ dryRun.ts                    `--dry-run`: checks settings and folders first
       ├─ moduleUsageScanner.ts        parses application source for remote modules
       ├─ consumers.ts                 `mfx consumers`: who uses a remote or module
       ├─ redact.ts                    hides URL credentials in every CLI output
       ├─ NodeWorkspaceFileDiscovery   recursive local scan, skipping node_modules
       ├─ MfxConfigStore               read-only user config, then live .vscode settings
       └─ shared parser / manifest / remote hydration / GraphGenerator

ExplorerApplication
  ├─ ConfigurationService
  │    └─ FederationDiscoveryService → parser → bundler extractor
  ├─ RemoteConfigurationService        persisted remote overrides + hydration
  ├─ RootAppController                 root persistence + host terminal workflow
  ├─ RemoteWorkflow                    remote editing + external remote workflow
  ├─ DependencyGraphManager            graph panel coordinator
  │    └─ GraphGenerator                pure six-pass graph generation
  └─ ExplorerStore → tree provider and graph commands
```

### Ownership map

| Area | Source of truth | Responsibility |
| --- | --- | --- |
| Activation/composition | `src/index.ts`, `src/app/compositionRoot.ts` | Build concrete services, register VS Code resources, start initialization |
| Application coordination | `src/app/explorerApplication.ts` | Coordinate loading, hydration, refresh, root/remote/graph actions |
| Ports | `src/app/ports.ts` | Define UI, filesystem, path, terminal, storage, and host boundaries |
| Discovery | `src/federation/configFileRegistry.ts`, `src/configurationService.ts` | Pure supported-file registry and injected discovery pipeline |
| Parsing | `src/parser/`, `src/extractors/` | Parse AST and extract normalized federation values |
| Root settings | `src/features/roots/` plus `src/infrastructure/node/rootConfigRepository.ts` | Validate/migrate JSON, persist roots and host settings, run host workflow |
| Remote settings | `src/features/remotes/` | Hydrate saved remote overrides and manage remote/external-remote actions |
| Explorer UI | `src/features/explorer/` | Own store, tree model, tree items, provider, and explorer commands |
| Dependency graph | `src/features/graph/` | Generate graph, render D3 webview, validate webview messages |
| CLI | `src/cli/`, `src/cli.ts` | Parse `mfx` commands, compose shared read-only inspection, render JSON/text/Mermaid |
| Node adapters | `src/infrastructure/node/` | CLI scanner and config store, filesystem paths, package-manager detection, JSON repositories |
| VS Code adapters | `src/infrastructure/vscode/` | Workspace discovery, dialogs, output channel, terminal implementation |
| Supporting UI | `src/features/onboarding/`, `src/app/welcome.ts`, `src/features/feedback/` | Onboarding, welcome panel, feedback/rating state |

## Runtime rules

### Activation and loading

`src/index.ts` only re-exports `activate` from `compositionRoot.ts`. Activation creates the application and provider, registers the tree view, commands, watchers, terminal lifecycle, onboarding timer, and rating state, then starts `application.initialize()`.

When roots exist, `ExplorerApplication.loadConfigurations()` runs this pipeline:

```text
root config JSON
  → configured root paths
  → registry file discovery (excluding node_modules)
  → AST parse + bundler extractor
  → remote package-manager enrichment
  → ExplorerStore discovered snapshot
  → persisted remote/external settings hydration
  → root-folder presentation state
  → open graph refresh
```

Loading is guarded by `ExplorerStore.isLoading`. A reload requested during a load is queued and runs after the current load finishes. Watcher reloads are debounced by 500 ms.

### State separation

Keep these states distinct:

- `UnifiedRootConfig`: persisted JSON roots, host commands, remote overrides, and external remotes.
- `Map<string, ModuleFederationConfig[]>`: fresh discovered federation data held by `ExplorerStore`.
- `ExplorerSnapshot`: read-only view of loaded configs, root folders, and loading state.
- `TerminalManager`: transient running host/remote terminal state; not persisted.
- `DependencyGraph`: derived from the current config map; not a persistence model.

`RemoteConfigurationService.hydrateRemoteConfigurations()` clones discovered configs before applying saved settings. Preserve this boundary when adding persisted fields.

The CLI composes these services directly in `src/cli/workspaceInspector.ts`. Keep it independent of `ExplorerApplication` and every module that imports `vscode`; its bundle must run under Node without a VS Code host. `MfxConfigStore` is read-only: a workspace entry in the user's `mfx.json` wins, otherwise it reads the current `.vscode/mf-explorer*.json` on every run. Do not cache or copy those settings. The extension continues using its own `.vscode/mf-explorer.json` workflow.

### Configuration parsing

The registry is the single list of supported file patterns and config types:

- Webpack: `webpack.config.*`.
- Rspack: `rspack.config.*`, using the Webpack extractor with `configType: 'rspack'`.
- Vite: `vite.config.*`.
- Rsbuild: `rsbuild.config.*`, falling back to the Webpack extractor for `tools.rspack` plugins.
- Native Federation: `federation.config.*`.
- Modern.js, Nx, and CRACO: `module-federation.config.*`, `modulefederation.config.*`, and `modern.config.*`. A plain exported object (Nx) takes its bundler from the config file in the same folder.

After those files, `FederationDiscoveryService` searches every other source file that mentions federation (`federationSourceFilter.ts`) and reads it with `extractors/anyConfig.ts`, the one place that lists plugin classes, helper packages, wrappers, chains, and runtime calls. Add new forms there. Files with the same application name in one project (nearest `package.json` or `project.json`) are merged; runtime remotes join the application that owns the file. `configType: 'other'` means that no supported bundler type applies.

`CONFIG_FILE_EXTENSIONS` lists the accepted extensions. `FEDERATION_WATCH_PATTERN` is derived from the registry; activation events in `package.json` must be updated by hand.

`parseConfigFile.ts` uses `@typescript-eslint/parser`. `astUtils.ts`, `expressionResolver.ts`, and `extractors/configObject.ts` resolve supported AST shapes without running config files. `moduleLinks.ts` parses the relative files that a config imports, and `staticValues.ts` writes variables, spreads, local function results, and imported values into the options object. Reassigned, repeated, and parameter names stay unresolved; never guess them. Options, `remotes`, or `exposes` that cannot be read become `CONFIG_OPTIONS_UNRESOLVED`; `partial` means that the application itself is known. When a bundler config imports a discovered `module-federation.config.*`, discovery keeps one of them. Dynamic strings remain placeholders. Extractors return `detected: false` when a candidate file does not contain a recognized federation shape.

Parse failures become `ConfigParseError` diagnostics. Discovery collects errors per file so one invalid file does not discard successful configurations from other roots.

Discovery is adapter-driven. `src/infrastructure/vscode/federationDiscovery.ts` uses `vscode.workspace.findFiles`; `NodeWorkspaceFileDiscovery` recursively scans local folders for the CLI and skips dependency and Git metadata directories. Both use `CONFIG_FILE_DEFINITIONS` and the same parser.

`mfx scan --json` returns schema version 1 with roots, static configurations, separate manifests, the static graph, and diagnostics. URL manifests are skipped unless `--allow-network` is passed. `mfx graph` supports JSON and Mermaid. `moduleUsages` counts an import only when it matches a remote declared by that application, and marks incomplete evidence as `unconfirmed`; never present a guess as confirmed. `--dry-run` must stay free of network access, the search for remote imports, and servers, and must work with every scanning command. `mfx serve` binds to 127.0.0.1, validates the Host header, sends no CORS headers, and accepts only GET and HEAD; preserve these limits. No CLI command starts applications or executes workspace configuration code.

### Tree and graph behavior

`ExplorerStore` publishes changes. `UnifiedModuleFederationProvider` subscribes and only translates state into VS Code tree items or drag/drop operations. Tree data is built by `treeModel.ts`; visual labels, commands, tooltips, and context values are built by `treeItemFactory.ts`.

`GraphGenerator` is pure. Its six passes analyze app capabilities, map remote consumption, create app nodes, add consumption edges, add exposed-module nodes, and add shared-dependency nodes. It uses exact/case-insensitive remote-name matching; ambiguous names, self-references, and unlinked remotes that resemble a scanned app become diagnostics. Similar names are never linked. Node `roles` come from what each app declares; an app with both roles has type `host` and group `bidirectional`. Shared nodes are emitted only when a dependency appears in more than one app.

`DependencyGraphManager` owns the VS Code webview panel. `webview/handlers.ts` validates incoming messages before opening configs or showing details. `webview/graphPage.ts` is the host-independent page shared with `mfx serve`; escape workspace data before inserting it as HTML. `webview/template.ts` adapts it to VS Code with bundled `media/d3.min.js` and CDN fallbacks.

## Safe change recipes

### Add or change supported bundler syntax

1. Update the extractor in `src/extractors/`.
2. Update `CONFIG_FILE_DEFINITIONS` in `src/federation/configFileRegistry.ts` if file patterns or config type change.
3. Update activation events in `package.json` for new filenames. The watch pattern follows the registry.
4. Add a focused fixture/test in `src/test/unit/federation/federationPipeline.test.ts` or a nearby parser test.
5. Update the support table and static-analysis notes in `README.md` and this guide if user behavior changed.

Do not create a second discovery path. `src/features/onboarding/workspaceScanner.ts` is an onboarding adapter over the shared registry/discovery service.

### Add or change a command

1. Add the command ID to `COMMAND_IDS` in `src/app/registerCommands.ts`.
2. Register it in the owning feature command module.
3. Add or update its `contributes.commands` and menu/context conditions in `package.json` when user-visible.
4. Guard tree arguments with the relevant predicate from `treeItemFactory.ts`.
5. Delegate to `ExplorerApplication` or a feature workflow, not directly to the tree provider.
6. Update command registration tests and README command documentation.

### Change root or remote persistence

Update the owning model in `src/features/roots/types.ts` or `src/federation/types.ts`, validation/migration in `rootConfigSchema.ts`, repository behavior if needed, and the owning workflow/service. Use `normalizePath()` and `findContainingRoot()` for path association. Add tests for multiple roots, duplicate names, missing folders, malformed JSON, and external remotes where relevant.

### Change graph behavior

Put graph derivation in `GraphGenerator`, not the webview manager. Keep graph-specific types in `src/features/graph/types.ts`. If a webview message changes, update the union/type guard in `webview/handlers.ts` and its boundary/security tests. Preserve diagnostics for missing names, self-references, and ambiguous app names.

### Change terminal behavior

Keep runtime bookkeeping in `TerminalManager`. Root apps use one terminal; remotes use build and preview/start terminals. Update close handling and disposed-terminal cleanup together. Register new listeners/timers in the activation context and cover behavior with `terminalManager.test.ts` or lifecycle tests.

## Validation

For source changes, run:

```bash
npm ci                 # first setup or lockfile changes
npm run typecheck
npm run lint
npm run compile
npm run test:headless
```

Run additional suites when affected:

```bash
npm run test:coverage       # coverage thresholds and baseline
npm run test:cli -- ./dist/mfx.js  # smoke test the built CLI (run npm run package first)
npm run test:manual         # manual-flow integration
npm run test:ui:headless    # configured and onboarding desktop flows
```

UI tests use VS Code Extension Tester and target VS Code 1.135.0 in their test configuration. They need a display; use the headless wrapper on Linux. CI uses Node.js 24, pins Ubuntu 24.04, runs Xvfb, and temporarily relaxes AppArmor's unprivileged-user-namespace restriction so ExTester's `openResources()` second-instance CLI call can open fixture workspaces. The UI helper also waits for the workbench to settle before opening a fixture because VS Code startup is slower and race-prone under CI. A separate `cli` job builds with Node.js 24, installs the packed tarball, and runs `scripts/smoke-cli.mjs` on Node.js 18.18 and 24. The smoke test also checks the topology of the real Nx and pnpm scaffolds in `src/test/fixtures/monorepos/`, and a polyrepo configuration.

For documentation-only changes, at minimum run `git diff --check` and verify relative links. Do not modify generated `dist/`, `out/`, coverage, test resources, or `.vsix` artifacts.

## Documentation and commits

Keep user behavior in `README.md`, architecture and ownership in `docs/architecture.md`, agent rules here, and active work in `roadmap.md`. Update docs when file locations, supported config types, commands, scripts, or persistence shape changes.

Use Conventional Commits: `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, or `chore:`. Keep commits focused and do not mix generated artifacts with source or documentation changes.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **module-federation-explorer** (2242 symbols, 5915 relationships, 168 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact analysis before editing.** Use `impact({target: "symbolName", direction: "upstream"})` (MCP) or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .` (CLI fallback); report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "master"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "master" --repo .`.
- **MUST warn the user** if impact analysis returns HIGH or CRITICAL risk before proceeding with edits.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- When exploring unfamiliar code, use `query({search_query: "concept"})` to find execution flows instead of grepping. It returns process-grouped results ranked by relevance.
- When you need full context on a specific symbol — callers, callees, which execution flows it participates in — use `context({name: "symbolName"})`.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/module-federation-explorer/context` | Codebase overview, check index freshness |
| `gitnexus://repo/module-federation-explorer/clusters` | All functional areas |
| `gitnexus://repo/module-federation-explorer/processes` | All execution flows |
| `gitnexus://repo/module-federation-explorer/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
