# Module Federation Explorer

<div style="display:flex;width:100%;justify-content:center">
<img src="./media/mfe-explorer-logo-big.png" alt="Module Federation Explorer Logo" width="450"/>
</div>

**See your whole federation, even when it is spread across repositories.**

## Install

**CLI, for AI agents and terminals** (Node.js 18.18 or later):

```sh
npm install --global github:andrecrjr/module-federation-explorer
mfx scan --dry-run
```

**VS Code extension, for exploring visually:** [install it from the Marketplace](https://marketplace.visualstudio.com/items?itemName=acjr.mf-explorer), or run:

```sh
code --install-extension acjr.mf-explorer
```

## Why it exists

With Module Federation, a change in one application can break another one that lives in a different repository. Each repository only knows about itself, so neither a developer nor an AI agent working in one of them can see who depends on it.

Module Federation Explorer reads the configuration of every application you point it at and answers:

- Who consumes this remote?
- What does each application expose?
- Which dependencies do they share?
- Which configurations are broken or could not be read?

**The goal:** give AI agents and developers a reliable map of the federation before they change code, without installing, building, or running the applications.

It comes in two forms built on the same core:

| | Best for | Guide |
| --- | --- | --- |
| **`mfx` CLI** | AI agents, scripts, and terminals. Prints JSON, Mermaid, or a short text summary. | [Use the CLI](#use-it-with-an-ai-agent) |
| **VS Code extension** | Exploring the tree and graph visually, and starting or stopping local apps. | [Use the extension](#vs-code-extension) |

You can use either one alone. When both are used, the CLI reads the settings saved by the extension.

[![DeepWiki](https://img.shields.io/badge/DeepWiki-andrecrjr%2Fmodule--federation--explorer-blue.svg?logo=data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACwAAAAyCAYAAAAnWDnqAAAAAXNSR0IArs4c6QAAA05JREFUaEPtmUtyEzEQhtWTQyQLHNak2AB7ZnyXZMEjXMGeK/AIi+QuHrMnbChYY7MIh8g01fJoopFb0uhhEqqcbWTp06/uv1saEDv4O3n3dV60RfP947Mm9/SQc0ICFQgzfc4CYZoTPAswgSJCCUJUnAAoRHOAUOcATwbmVLWdGoH//PB8mnKqScAhsD0kYP3j/Yt5LPQe2KvcXmGvRHcDnpxfL2zOYJ1mFwrryWTz0advv1Ut4CJgf5uhDuDj5eUcAUoahrdY/56ebRWeraTjMt/00Sh3UDtjgHtQNHwcRGOC98BJEAEymycmYcWwOprTgcB6VZ5JK5TAJ+fXGLBm3FDAmn6oPPjR4rKCAoJCal2eAiQp2x0vxTPB3ALO2CRkwmDy5WohzBDwSEFKRwPbknEggCPB/imwrycgxX2NzoMCHhPkDwqYMr9tRcP5qNrMZHkVnOjRMWwLCcr8ohBVb1OMjxLwGCvjTikrsBOiA6fNyCrm8V1rP93iVPpwaE+gO0SsWmPiXB+jikdf6SizrT5qKasx5j8ABbHpFTx+vFXp9EnYQmLx02h1QTTrl6eDqxLnGjporxl3NL3agEvXdT0WmEost648sQOYAeJS9Q7bfUVoMGnjo4AZdUMQku50McDcMWcBPvr0SzbTAFDfvJqwLzgxwATnCgnp4wDl6Aa+Ax283gghmj+vj7feE2KBBRMW3FzOpLOADl0Isb5587h/U4gGvkt5v60Z1VLG8BhYjbzRwyQZemwAd6cCR5/XFWLYZRIMpX39AR0tjaGGiGzLVyhse5C9RKC6ai42ppWPKiBagOvaYk8lO7DajerabOZP46Lby5wKjw1HCRx7p9sVMOWGzb/vA1hwiWc6jm3MvQDTogQkiqIhJV0nBQBTU+3okKCFDy9WwferkHjtxib7t3xIUQtHxnIwtx4mpg26/HfwVNVDb4oI9RHmx5WGelRVlrtiw43zboCLaxv46AZeB3IlTkwouebTr1y2NjSpHz68WNFjHvupy3q8TFn3Hos2IAk4Ju5dCo8B3wP7VPr/FGaKiG+T+v+TQqIrOqMTL1VdWV1DdmcbO8KXBz6esmYWYKPwDL5b5FA1a0hwapHiom0r/cKaoqr+27/XcrS5UwSMbQAAAABJRU5ErkJggg==)](https://deepwiki.com/andrecrjr/module-federation-explorer)

## Use it with an AI agent

`mfx` is read-only: it never runs workspace code, starts applications, or calls an AI provider. It works without VS Code.

After [installing it](#install), run:

```sh
mfx scan --json
mfx scan ./apps --json
mfx graph --format mermaid
mfx serve
mfx agent-skill
```

Running `mfx` or `mfx scan` with no path uses the saved roots for the current workspace. If none exist, the CLI reads the extension's `.vscode/mf-explorer.json` or `.vscode/mf-explorer.roots.json` on every run, so changes made in the extension are picked up immediately. With no configuration, it scans the current directory. Path arguments override the saved roots; combine them with `--config FILE` to keep that file's remote and manifest settings.

When a command fails, stderr points to `mfx agent-skill` and `mfx --help`, so an agent can correct itself. The skill lists the commands, exit codes, and how to handle each error.

### Start with a dry run

Add `--dry-run` to any command to check it before trusting its answer:

```sh
mfx scan ../shell ../cart --dry-run
```

<img src="./media/cli-dry-run.png" alt="Dry run listing the settings, folders, applications, and two remotes that are not in the scanned folders" width="820"/>

It shows which settings and folders would be used, the applications found, the remotes missing from those folders, and any misconfiguration. It never uses the network or starts a server, and it exits with status 1 when something must be fixed. The bundled skill tells AI agents to run this first.

### Find who uses a module

```sh
mfx consumers cart/Button ../shell ../cart
```

<img src="./media/cli-consumers.png" alt="mfx consumers showing that shell and catalog import cart/AddToCart, with the file and line of each import" width="700"/>

`mfx consumers` lists the applications, files, and lines that load a remote, or one of its modules, through `import`, `import()`, `require`, or `loadRemote`. Source is parsed, never executed.

Not every import is a remote. A usage counts only when it matches a remote declared by that application, and it is marked `unconfirmed` when the evidence is incomplete: a package has the same name, the scanned provider does not expose the module, or the remote is not declared. Path aliases from bundlers and `tsconfig.json` are not resolved. Modules chosen at runtime are reported as `DYNAMIC_REMOTE_MODULE`. Files in `node_modules`, `dist`, `build`, `out`, `coverage`, and hidden folders are skipped.

### Get a summary

Without `--json`, `mfx scan` prints a short summary for people:

<img src="./media/cli-scan.png" alt="mfx scan summary with the number of hosts, remotes, shared dependencies, exposed modules, and diagnostics" width="700"/>

### Polyrepos and monorepos

For a polyrepo, pass each cloned repository. Remotes are matched to applications by name, ignoring case, across all of them:

```sh
mfx scan ../shell ../cart ../checkout --json
```

`mfx graph` and `mfx serve` accept several paths too. To avoid repeating them, save the list in a file and use `mfx scan --config roots.json`. Relative roots are resolved from the folder where you run the command:

```json
{ "roots": ["/code/shell", "/code/cart", "/code/checkout"] }
```

For a monorepo, run `mfx scan` at its root; every supported application below it is found, except in `node_modules`. The smoke test covers Nx and pnpm workspaces. Nx remotes listed by name have no URL in source, so they appear as `[WORKSPACE: name]`.

An application is a `host` when it consumes remotes, a `remote` when it exposes modules or is consumed, or both; the graph lists this in `roles`. When a remote is not linked but its name resembles a scanned application, such as `remoteApp` and `remote_app`, the report warns with `possible-name-mismatch` instead of guessing.

### View the graph in a browser

`mfx serve` starts a read-only server at `http://127.0.0.1:4870` and runs until you press Ctrl+C. Use `--port N` to change the port, or `--port 0` to pick a free one. It accepts the same paths, `--config`, and `--allow-network` options as `scan`.

| Path | Returns |
| --- | --- |
| `/` | Interactive dependency graph and diagnostics |
| `/api/report` | The same JSON as `mfx scan --json` |
| `/api/graph` | The same JSON as `mfx graph` |

Every request scans the workspace again, so reload the page to see configuration changes. The server accepts connections from this machine only and does not start your applications.

### Configuration and output

URL user information and sensitive query values, such as `token` or `api_key`, appear as `REDACTED` in all output. Detection of query values is based on the parameter name.

Missing roots and unreadable folders are reported as diagnostics while the rest of the workspace is scanned. `mfx graph` writes diagnostics to stderr, so stdout stays valid JSON or Mermaid.

To override those settings for the CLI only, create a per-user `mfx.json` (`$XDG_CONFIG_HOME/mfx/mfx.json` on Linux, `~/Library/Application Support/mfx/mfx.json` on macOS, and `%APPDATA%/mfx/mfx.json` on Windows). The CLI never writes this file. Workspace entries contain the same roots, manifest sources, remote overrides, and external remotes used by the extension. The extension continues to use its `.vscode` configuration and does not switch to the CLI store.

```json
{
  "schemaVersion": 1,
  "workspaces": {
    "/workspace": {
      "roots": ["/workspace/apps/checkout"]
    }
  }
}
```

Local manifests are read automatically. Configured URL manifests are skipped unless you pass `--allow-network`. The graph is based on static configuration and saved remote settings; manifests remain separate in the JSON report. The CLI does not provide the extension's tree, onboarding, or terminal workflows. Node.js 18.18 or later is required.

The installable AI skill lives at [`.agents/skills/module-federation-explorer/SKILL.md`](.agents/skills/module-federation-explorer/SKILL.md); `mfx agent-skill` prints the same file for agents that support direct skill installation.

## Troubleshooting

`mfx` reads source and never executes it. It follows variables, spreads, simple functions, and relative imports, including JSON files such as `package.json`. A value that only exists when code runs cannot be read. It is reported instead of guessed, so start with `--dry-run` and look for these signs:

| What you see | Why | What to do |
| --- | --- | --- |
| `CONFIG_OPTIONS_UNRESOLVED` | The plugin receives all or some options from a package, a missing or broken file, a path alias, or code that must run. The message says whether the application is missing or only incomplete. | Open the file at the reported line. If possible, export a plain object from a relative file. |
| `missing-config-name` | The name is built at runtime, for example with `new`, `replace()`, or an environment variable. The application is left out of the graph. | Write `name` as text. `mfx` can read `` `${prefix}_app` `` when `prefix` is a constant. |
| `[VAR: x]`, `[ENV: env.X]`, `[FUNC: x()]`, `[CONDITIONAL]`, `[EXPR]` as a URL | The remote URL depends on a runtime value. Links between applications still work, because they use names. | Check the value in your environment or deployment settings. |
| `NO_FEDERATION_FOUND`, or an application is missing without a warning | The folder is wrong, the file is in a skipped folder such as `tests` or `dist`, or a company package creates the plugin for you. | Check the path. If a package hides the plugin, add the options to a [`module-federation.config.*`](#supported-configuration-files) file. |
| `DYNAMIC_REMOTE_MODULE` | The code chooses the module at runtime, as in ``loadRemote(`${scope}/${module}`)``. | Read the reported line; the list of consumers is incomplete. |
| `unconfirmed` in `consumers` | An import looks like a remote, but the evidence is incomplete. | Open the reported file. `undeclared-remote` often means that the project's own config was not found. |
| An import through an alias is not listed | Aliases from bundlers and `tsconfig.json` are not resolved. | Search the code for the alias. |
| `possible-name-mismatch` | A remote and a scanned application have similar names. | Compare their URLs, then use the same name in both. |

## How it fits with Nx and monorepo tools

Nx, pnpm workspaces, and similar tools organize, install, build, and run projects. Module Federation Explorer does none of that. It only reads the federation, so it complements them.

| | Nx and monorepo tools | Module Federation Explorer |
| --- | --- | --- |
| Main job | Build, cache, and run projects | Show how federated applications connect |
| Scope | The workspace where it is configured | Any folders you pass, including separate repositories |
| Setup in your projects | Workspace configuration | None |
| Bundlers | Depends on the tool and its plugins | Webpack, Rspack, Vite, Rsbuild, Modern.js, and [others](#supported-configuration-files) in the same graph |
| Output for AI agents | Depends on the tool | JSON report, diagnostics, and a bundled agent skill |

It is most useful when your applications live in **separate repositories**. In a single Nx workspace, use Nx to build and run, and `mfx` when you need the federation view: exposed modules, remotes, and shared dependencies.

It reads source files, so it shows what is declared, not what is deployed or loaded at runtime.

## VS Code extension

The extension brings the same map into VS Code so you can:

- understand which applications consume which remotes;
- open exposed-module source files directly from the tree;
- see external remotes and shared dependencies in the same graph;
- onboard an unfamiliar workspace without manually finding every config file;
- start and stop host and remote development processes from integrated terminals.

### When it helps

Use it when you are:

- working on a multi-app or multi-root federation workspace;
- joining a project and need to understand its host/remote topology quickly;
- tracing an integration issue from a host to the remote or exposed module involved;
- checking which applications share dependencies;
- switching between local host and remote development sessions;
- combining workspace applications with remotes deployed somewhere else.

It is a local development companion, not a production runtime monitor. It brings together the information already present in your workspace and manages the local commands you choose to run.

## See it in action

### Explore the federation tree

Browse configured hosts, their remotes, and exposed modules. Select an exposed module to open its source file.

![Module Federation Explorer tree showing hosts, remotes, and exposed modules](./media/mfe-explorer-tree.png)

### Understand the dependency graph

Open the graph to see consumes, exposes, shares, and bidirectional relationships. External remotes, shared dependencies, and exposed modules are represented separately so the shape of the system is easier to reason about.

![Module Federation dependency graph with a host, remotes, an external remote, exposed modules, and shared dependencies](./media/dependency-graph.png)

The graph also supports reset view, physics on/off, export to JSON, node details, and opening a workspace application's configuration file. Dragged node positions persist for the workspace until Reset View is used.

## Extension quick start

### 1. Install and open a federation workspace

Install **Module Federation Explorer** from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=acjr.mf-explorer), then open a workspace containing one or more supported federation projects.

### 2. Add projects to the Explorer

If no roots or explicit manifest sources are configured, the extension can scan the workspace and open onboarding. Select the projects you want to manage and import them as hosts or as remotes belonging to a host.

You can also configure projects manually:

1. Open the **Module Federation Explorer** view in the Explorer sidebar.
2. Choose **Change Configuration File** if you want a file other than the default `.vscode/mf-explorer.json`. Existing `.vscode/mf-explorer.roots.json` files are migrated automatically; the legacy file is left untouched.
3. Choose **Add New Host Folder** and select a folder containing a federation configuration.
4. Expand the host to inspect its remotes and exposed modules.

The extension does not automatically add every detected project as a root. This keeps the Explorer focused on the applications you choose, while onboarding can help you select and relate several projects at once.

### 3. Inspect and run the system

- Use **Show Dependency Graph** from the Explorer view toolbar to understand relationships.
- Use the host context actions to configure, start, or stop a host application.
- Use the remote context actions to configure its folder and commands, then start or stop it.
- Use **Add External Remote** when a host consumes a remote that is not available as a local workspace project.

## What the extension provides

### Workspace discovery

Scan configured root folders for supported Module Federation configuration files and `mf-manifest.json` artifacts. Discovery is de-duplicated, excludes `node_modules`, and keeps successful records available even when another file has a parse error.

### Tree exploration

Inspect hosts, remotes, exposed modules, source paths, remote URLs, configuration types, and running state in the VS Code Explorer view. Discovered manifests appear in a separate **Manifests** group with their source, environment, ID, diagnostics, and last-loaded timestamp. Root folders can be reordered by drag and drop.

### Dependency visualization

The graph makes these relationships visible:

- host and workspace-remote applications;
- external remotes with no matching workspace configuration;
- exposed-module nodes and `exposes` edges;
- shared-dependency nodes when a dependency is shared by more than one application;
- `consumes` edges, including bidirectional relationships.

### Local terminal workflows

- Hosts run in one integrated terminal.
- Remotes use one terminal for the build command and one for the preview/start command.
- The extension detects `npm`, `pnpm`, or `yarn` conventions and lets you edit folders and commands when project defaults are missing or outdated.
- Running indicators are cleaned up when terminals close or stale processes disappear.

### Live updates and persistence

The extension updates when supported federation configuration files and manifests change. Your selected root folders, host commands, remote folders, remote commands, external remotes, and manifest sources are kept between sessions.

## Supported configuration files

Module Federation Explorer first reads these well-known files, then looks for federation in every other JavaScript and TypeScript file.

| Configuration type | Files | Recognized shape |
| --- | --- | --- |
| Webpack | `webpack.config.*` | `new ModuleFederationPlugin({ ... })`, the Node.js plugins, or Angular's `withModuleFederationPlugin({ ... })` |
| Rspack | `rspack.config.*` | `new ModuleFederationPlugin({ ... })` |
| Vite | `vite.config.*` | Federation plugin in the config, including conditional ones |
| Rsbuild | `rsbuild.config.*` | `moduleFederation.options`, a federation plugin, or `new ModuleFederationPlugin({ ... })` in `tools.rspack` |
| Modern.js | `module-federation.config.*`, `modern.config.*` | `createModuleFederationConfig({ ... })` or `moduleFederationPlugin({ config: { ... } })` |
| Nx | `module-federation.config.*` | Exported object with `remotes` or `exposes`; reported with the bundler configured in the same folder |
| CRACO and Create React App | `modulefederation.config.*` | Exported object with `remotes` or `exposes` |
| Native Federation | `federation.config.*` | `withNativeFederation({ ... })` |

**Any other file name** works too, such as `webpack.prod.js`, `config/module-federation.js`, `next.config.js`, `vue.config.js`, or `metro.config.js`. These forms are recognized:

- Plugin classes, including renamed ones: `ModuleFederationPlugin`, `NextFederationPlugin`, `UniversalFederationPlugin`, `NodeFederationPlugin`, and Re.Pack's `ModuleFederationPluginV1` and `V2`.
- Webpack chains, as in `config.plugin('mf').use(ModuleFederationPlugin, [{ ... }])`.
- Helper functions imported from federation packages, for Rslib, Rollup, esbuild, Metro, Angular, and Nx.
- Your own local functions that create the plugin.
- The `mf` key in Umi's `.umirc.*` or `config/config.*`.
- Remotes registered in application code with `init`, `createInstance`, or `registerRemotes` from the federation runtime, `initFederation`, or Nx's `setRemoteDefinitions`.
- Remote maps in `federation.manifest.json`, `mf.manifest.json`, and `module-federation.manifest.json`.

Development, production, browser, and server files with the same `name` in one project are shown as one application. When their values differ, the development or browser file wins. Tests, `dist`, `out`, `coverage`, and hidden folders are skipped in this second search. Applications without a build tool of their own type are reported as `other`.

Each file can use the `js`, `ts`, `mjs`, `mts`, `cjs`, or `cts` extension. Options can be written in place, kept in a variable, or imported from a relative file, as in `new ModuleFederationPlugin(importedConfig)`. See [Troubleshooting](#troubleshooting) for what cannot be read. In VS Code, refresh the explorer after creating a file whose name is not in this table.

The Explorer shows the relationships and values it can identify from each supported project. Values that depend on runtime environment or functions may appear as placeholders.

## Root configuration

The default file is `.vscode/mf-explorer.json` in the first workspace folder. Root paths are stored as absolute, normalized paths. The legacy `.vscode/mf-explorer.roots.json` file is read only when the new file does not exist, then copied to the new filename without deleting or changing the legacy file. An explicitly selected custom configuration path always takes precedence.

Minimal configuration:

```json
{
  "roots": ["/workspace/host"]
}
```

Manifest sources can be discovered automatically below `roots` and can also be registered explicitly. Local locations are resolved from the workspace root; URL sources must use `http` or `https`.

```json
{
  "roots": ["/workspace/host"],
  "manifestSources": [
    {
      "kind": "local",
      "location": "apps/catalog/mf-manifest.json",
      "environment": "local"
    },
    {
      "kind": "url",
      "location": "https://staging.example.test/mf-manifest.json",
      "environment": "staging"
    }
  ]
}
```

Manifest JSON is parsed as data only. The extension does not execute configuration files or `remoteEntry.js`; malformed sources produce diagnostics while valid manifests remain available. Manifest records carry `provenance: "manifest"`, while static AST records carry `provenance: "static"`.

Optional per-root settings store host commands, local remote overrides, and external remotes:

```json
{
  "roots": ["/workspace/host"],
  "rootConfigs": {
    "/workspace/host": {
      "startCommand": "pnpm run dev",
      "remotes": {
        "auth": {
          "name": "auth",
          "folder": "../auth",
          "packageManager": "pnpm",
          "configType": "vite",
          "buildCommand": "pnpm run build",
          "startCommand": "pnpm run preview"
        }
      },
      "externalRemotes": {
        "catalog": {
          "name": "catalog",
          "url": "https://example.test/catalog/remoteEntry.js",
          "configType": "external",
          "isExternal": true
        }
      }
    }
  }
}
```

The Explorer combines newly discovered project information with your saved choices when it reloads.

## Common workflows

### Hosts

- Add or remove root folders from the Explorer toolbar or context menu.
- Configure a host start command; the extension suggests a command from the detected lockfile and bundler conventions.
- Start or stop a host application in one integrated terminal.
- Drag root folders to change their persisted order.

### Remotes

- Start a configured remote with separate build and preview/start terminals.
- Configure the remote project folder, build command, or preview command when values are missing or outdated.
- Stop a running remote from the tree.
- Add an external remote by name and URL. External remotes are persisted under their owning host and are not parsed from a local project.

### Graph

Click a workspace application node to view details or open its configuration file.

## Important boundaries and troubleshooting

- **The tree is empty:** add a host folder, or wait for onboarding to detect supported projects. Detected projects are suggestions; they are not all added automatically.
- **A configuration is not recognized:** confirm the filename and supported project type in the support table. Projects that build their settings at runtime may show placeholders for values the Explorer cannot identify.
- **A URL or path shows a placeholder:** the value is dynamic. Placeholders are intentional because the extension does not evaluate environment variables, functions, or other runtime expressions.
- **A local remote cannot be started:** configure a valid project folder and its build/start commands. External remotes are represented by their URL and are not started as local processes.
- **A file has a parse problem:** the affected file produces a diagnostic, while valid configurations from other roots can still load.
- **A manifest cannot be loaded:** check its local path or URL and inspect the output diagnostics. Other valid projects and manifests remain available.

## Extension commands

Most actions are available from the Explorer view toolbar, the host/remote context menus, or the command palette.

| Area | User-facing actions |
| --- | --- |
| Explorer | Refresh, show/focus/open the view, show the welcome page |
| Hosts | Add/remove host folder, change configuration file, configure/edit/start/stop host |
| Remotes | Edit remote folder or commands, start/stop remote, add/remove external remote |
| Graph | Show dependency graph, reset or export the graph from the graph panel |

## Requirements

- Visual Studio Code 1.80 or newer.
- Node.js and a package manager (`npm`, `pnpm`, or `yarn`) for projects managed by the extension.
- A workspace containing supported Module Federation configuration files.

For development and contribution instructions, see the [contributing and development guide](docs/contributing.md).

## Support and license

Created by [Andre Carlos Jr](https://ac-jr.com). Run `mfx about-acjr` to open the website.

Found a problem? [Open an issue](https://github.com/andrecrjr/module-federation-explorer/issues/new), or run `mfx problem` for the support links and the version details to include. Remove private URLs and names first, because issues are public.

If this extension improves your Module Federation workflow, support the project on [Ko-fi](https://ko-fi.com/andrecrjr).

Released under the MIT License. See [`LICENSE.md`](LICENSE.md).
