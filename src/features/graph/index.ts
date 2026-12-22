export { DependencyGraphManager } from './dependencyGraph';
export { GraphGenerator } from './generator';
export { WebviewMessageHandler, isWebviewMessage } from './webview/handlers';
export { generateWebviewContent } from './webview/template';
export { serializeForScript } from './webview/graphPage';
export type {
  AppCapability,
  D3GraphData,
  D3Link,
  DependencyGraph,
  DependencyGraphEdge,
  DependencyGraphNode,
  GraphAppRole,
  GraphDiagnostic,
  GraphGenerationResult
} from './types';
