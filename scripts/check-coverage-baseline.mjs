import { readFile } from 'node:fs/promises';
import path from 'node:path';

const reportPath = path.resolve('reports/coverage/coverage-summary.json');
const baselinePath = path.resolve('coverage-baseline.json');
const report = JSON.parse(await readFile(reportPath, 'utf8'));
const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
const metrics = ['lines', 'statements', 'functions', 'branches'];
const minimum = Number(process.env.COVERAGE_MINIMUM ?? 80);
const fileRequirements = {
  'src/cli/arguments.ts': { lines: 90, branches: 85, functions: 95 },
  'src/cli/dryRun.ts': { lines: 90, branches: 80, functions: 95 },
  'src/cli/consumers.ts': { lines: 90, branches: 80, functions: 95 },
  'src/cli/moduleUsageScanner.ts': { lines: 90, branches: 85, functions: 95 },
  'src/extractors/anyConfig.ts': { lines: 90, branches: 85, functions: 95 },
  'src/federation/configFileRegistry.ts': { lines: 90, branches: 85, functions: 95 },
  'src/parser/moduleLinks.ts': { lines: 90, branches: 85, functions: 95 },
  'src/parser/staticValues.ts': { lines: 90, branches: 80, functions: 95 },
  'src/federation/remoteModuleUsage.ts': { lines: 90, branches: 85, functions: 95 },
  'src/cli/redact.ts': { lines: 95, branches: 90, functions: 95 },
  'src/cli/server.ts': { lines: 90, branches: 80, functions: 90 },
  'src/cli/render.ts': { lines: 85, branches: 70, functions: 95 },
  'src/cli/run.ts': { lines: 85, branches: 85, functions: 80 },
  'src/cli/workspaceInspector.ts': { lines: 80, branches: 70, functions: 55 },
  'src/infrastructure/node/mfxConfigStore.ts': { lines: 90, branches: 80, functions: 95 },
  'src/infrastructure/node/workspaceFileDiscovery.ts': { lines: 95, branches: 90, functions: 95 }
};
const regressions = [];

if (!Number.isFinite(minimum) || minimum < 0 || minimum > 100) {
  console.error(`Invalid COVERAGE_MINIMUM: ${process.env.COVERAGE_MINIMUM}`);
  process.exit(1);
}

for (const metric of metrics) {
  const current = Number(report.total?.[metric]?.pct);
  const baselineValue = Number(baseline[metric]);
  const expected = Math.max(minimum, baselineValue);
  if (!Number.isFinite(current) || !Number.isFinite(baselineValue)) {
    regressions.push(`${metric}: missing coverage value`);
    continue;
  }
  if (current + 0.01 < expected) {
    regressions.push(`${metric}: ${current.toFixed(2)}% is below required ${expected.toFixed(2)}%`);
  }
}

for (const [file, requirements] of Object.entries(fileRequirements)) {
  const coverage = report[path.resolve(file)];
  if (!coverage) {
    regressions.push(`${file}: missing coverage report`);
    continue;
  }
  for (const [metric, expected] of Object.entries(requirements)) {
    const current = Number(coverage[metric]?.pct);
    if (!Number.isFinite(current)) {
      regressions.push(`${file} ${metric}: missing coverage value`);
    } else if (current + 0.01 < expected) {
      regressions.push(`${file} ${metric}: ${current.toFixed(2)}% is below required ${expected}%`);
    }
  }
}

if (regressions.length > 0) {
  console.error('Coverage regression detected:');
  for (const regression of regressions) console.error(`- ${regression}`);
  process.exitCode = 1;
} else {
  console.log(
    `Coverage meets ${minimum.toFixed(0)}% minimum and ${Object.keys(fileRequirements).length} CLI file floors: ${metrics.map(metric => `${metric} ${Number(report.total[metric].pct).toFixed(2)}%`).join(', ')}`
  );
}
