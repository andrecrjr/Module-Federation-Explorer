# Monorepo fixtures

Real scaffolds reduced to the files that `mfx` reads. They are scanned as source and cannot be installed or run.

| Folder             | Origin                                                                                                                                                                                                        | License                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `nx`               | Output of `nx g @nx/react:host apps/shell --remotes=shop,cart --bundler=rspack`, Nx 22.7.12                                                                                                                   | MIT                                 |
| `pnpm`             | `react-manifest-example` from [module-federation-examples](https://github.com/module-federation/module-federation-examples/tree/44cff2e18ecefb78f2c4a162ecfb6e7f2777686c/react-manifest-example) at `44cff2e` | MIT, see `pnpm/LICENSE`             |
| `imported-options` | `clo` from the same repository and commit; each bundler config imports its federation options                                                                                                                 | MIT, see `imported-options/LICENSE` |

Bundler and federation configs, and the source files that load remote modules, keep their original content and were only reformatted. Other application source, assets, lockfiles, and unrelated dependencies were removed.
