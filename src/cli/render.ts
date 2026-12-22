import type { DependencyGraph } from '../features/graph/types';
import type { InspectionDiagnostic, WorkspaceInspectionReport } from './workspaceInspector';

export function renderDiagnostics(diagnostics: readonly InspectionDiagnostic[]): string[] {
  return diagnostics.map(
    item => `${item.severity.toUpperCase()} ${item.code}${item.path ? ` ${item.path}` : ''}: ${item.message}`
  );
}

export function renderScanText(report: WorkspaceInspectionReport): string {
  const metadata = report.graph.metadata;
  const lines = [
    `Module Federation Explorer · ${report.workspace}`,
    `Roots: ${report.roots.length} · Configurations: ${report.configurations.length} · Manifests: ${report.manifests.length}`,
    `Graph: ${metadata.totalHosts} hosts · ${metadata.totalRemotes} remotes · ${metadata.totalSharedDeps} shared dependencies · ${metadata.totalExposedModules} exposed modules`,
    `Remote module usages: ${report.moduleUsages.length}`,
    `Diagnostics: ${report.diagnostics.filter(item => item.severity === 'error').length} errors · ${report.diagnostics.filter(item => item.severity === 'warning').length} warnings`
  ];
  lines.push(...renderDiagnostics(report.diagnostics));
  return `${lines.join('\n')}\n`;
}

/** Encodes Mermaid syntax characters as `#code;` entities; labels must also be emitted inside quotes. */
function mermaidLabel(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/["#&<>`\\]/g, character => `#${character.charCodeAt(0)};`);
}

export function renderMermaidGraph(graph: DependencyGraph): string {
  const ids = new Map(graph.nodes.map((node, index) => [node.id, `node_${index}`]));
  const lines = ['flowchart LR'];
  for (const node of graph.nodes) {
    const id = ids.get(node.id);
    if (id) lines.push(`  ${id}["${mermaidLabel(node.label)} (${node.type})"]`);
  }
  for (const edge of graph.edges) {
    const from = ids.get(edge.from);
    const to = ids.get(edge.to);
    if (from && to) lines.push(`  ${from} -->|"${mermaidLabel(edge.label || edge.type)}"| ${to}`);
  }
  return `${lines.join('\n')}\n`;
}
