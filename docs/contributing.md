# Contributing and development

This guide covers local development, validation, performance checks, and contribution conventions for Module Federation Explorer.

## Requirements

- Node.js 24.
- npm, pnpm, or yarn.
- A graphical display for desktop UI tests, unless they run through the headless wrapper.

## Development setup

```bash
make setup
make check
```

Useful Make targets:

| Target | Purpose |
| --- | --- |
| `make setup` | Install locked dependencies |
| `make run` | Launch the VS Code Extension Development Host |
| `make watch` | Rebuild the extension bundle on changes |
| `make format` | Format supported files with Oxfmt |
| `make format-check` | Check formatting without writing files |
| `make lint` | Run Oxlint |
| `make check` | Run formatting, lint, typecheck, and headless tests |
| `make vsce` | Build and package a `.vsix` with VSCE |
| `make install` | Install the generated `.vsix` in VS Code |

Equivalent npm scripts include:

```bash
npm run format
npm run format:check
npm run watch
npm run lint
npm run typecheck
npm run compile
npm run package
npm run clean:test
npm run test:headless
npm run test:coverage
npm run test:cli -- ./dist/mfx.js
npm run test:manual
npm run test:ui
npm run test:ui:headless
npm run vsce
```

Desktop UI tests use VS Code Extension Tester and need a graphical display. On headless Linux, use `npm run test:ui:headless`.

`npm run test:cli` smoke tests a built or installed `mfx`; run `npm run package` first. CI installs the packed tarball and runs it on Node.js 18.18 and 24.

`make package` is kept as an alias for `make vsce`. The generated `.vsix` can be installed with `make install` or through the VS Code Extensions view.

## Measure extension startup

The performance benchmark compares two Git refs in clean VS Code test hosts. It reports median and p95 timings for activation return, static-tree readiness, complete application data, registration milestones, runner time, and compile time. It uses an external tree-provider probe, so `master` does not need the refactor’s test or instrumentation files.

```bash
rtk npm run perf:extension -- --base master --head feature/refactoring --runs 5 --mode cold,warm
```

Run `npm run test:performance-cli` to test the report parser and statistics helpers.

## Contribution guidelines

Pull requests are welcome. Keep changes focused, preserve strict TypeScript boundaries, add or update tests for behavior changes, and use Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).

Read the [architecture guide](architecture.md) before changing cross-feature behavior and the [agent guide](../AGENTS.md) for repository-specific coding rules.
