/** Supported federation configuration formats. `other` covers the runtime API and build tools without their own type. */
export type FederationConfigType = 'webpack' | 'vite' | 'modernjs' | 'rsbuild' | 'rspack' | 'other';

/** Identifies the source of normalized federation data. */
export type DataProvenance = 'static' | 'manifest' | 'merged';

/** A remote may also be added manually as an external URL. */
export type RemoteConfigType = FederationConfigType | 'external';

/** Represents a Module Federation remote application. */
export interface Remote {
  packageManager: string;
  name: string;
  /** Key used in `remotes` and in imports, when it differs from the remote's federation name. */
  alias?: string;
  url?: string;
  folder: string;
  configSource?: string;
  remoteEntry?: string;
  startCommand?: string;
  buildCommand?: string;
  configType: RemoteConfigType;
  isExternal?: boolean;
}

/** Represents a Module Federation exposed module. */
export interface ExposedModule {
  name: string;
  path: string;
  remoteName: string;
  configSource?: string;
}

/** Represents a Module Federation configuration discovered in a project. */
export interface ModuleFederationConfig {
  name: string;
  remotes: Remote[];
  exposes: ExposedModule[];
  shared: SharedDependency[];
  provenance: DataProvenance;
  detected?: boolean;
  configType: FederationConfigType;
  configPath: string;
  /** File that declares the federation options, when `configPath` imports them. */
  optionsPath?: string;
  /** Local files imported by `configPath`; used to merge duplicates during discovery and then removed. */
  importedPaths?: string[];
  /** Other applications configured by the same file; discovery lists them separately. */
  otherApplications?: ModuleFederationConfig[];
  /** Remotes were registered in application source; discovery adds them to the application that owns the file. */
  runtime?: boolean;
  /** Line of a federation plugin whose options could not be read from source. */
  unresolvedLine?: number;
}

/** Represents shared dependency information. */
export interface SharedDependency {
  name: string;
  version?: string;
  singleton?: boolean;
  eager?: boolean;
  requiredVersion?: string;
  strictVersion?: boolean;
}
