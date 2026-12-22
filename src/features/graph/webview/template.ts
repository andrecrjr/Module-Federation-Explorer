import * as vscode from 'vscode';
import * as path from 'path';
import type { DependencyGraph, GraphNodePositions } from '../types';
import { renderGraphPage } from './graphPage';

/** Renders the dependency graph for a VS Code webview, with CDN fallbacks for the bundled D3 script. */
export function generateWebviewContent(
  webview: vscode.Webview,
  extensionPath: string,
  graph: DependencyGraph,
  savedNodePositions: GraphNodePositions = {}
): string {
  const d3Uri = webview.asWebviewUri(vscode.Uri.file(path.join(extensionPath, 'media', 'd3.min.js')));
  return renderGraphPage({
    graph,
    savedNodePositions,
    contentSecurityPolicy: `default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval' ${webview.cspSource} https://d3js.org https://cdn.jsdelivr.net https://unpkg.com;`,
    d3Sources: [
      d3Uri.toString(),
      'https://d3js.org/d3.v7.min.js',
      'https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js',
      'https://unpkg.com/d3@7/dist/d3.min.js'
    ]
  });
}
