#!/usr/bin/env node
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getOrAnalyzeRepository, type RepositoryAnalysis } from './services/repositoryAnalyzer.js';
import { analyzeMultiFileChangeImpact, type ChangeImpactReport } from './services/impactAnalyzer.js';
import { analyzeGraphDiagnostics, type GraphDiagnosticsReport } from './services/graphDiagnostics.js';
import { resolveRepository } from './services/workspaceResolver.js';
import { startMcpStdioServer } from './mcp.js';

export type OutputFormat = 'json' | 'markdown' | 'sarif';

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const VALUE_FLAGS = new Set(['--format', '-f', '--repo']);

function parseFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  const eqPrefix = `${flag}=`;
  const eqArg = args.find((a) => a.startsWith(eqPrefix));
  return eqArg ? eqArg.slice(eqPrefix.length) : undefined;
}

function validateFlagHasValue(args: string[], flag: string): string | null {
  const idx = args.indexOf(flag);
  if (idx !== -1) {
    const next = args[idx + 1];
    if (!next || next.startsWith('-')) {
      return `Missing value for flag "${flag}".`;
    }
  }
  const eqPrefix = `${flag}=`;
  const eqArg = args.find((a) => a.startsWith(eqPrefix));
  if (eqArg && eqArg.slice(eqPrefix.length).length === 0) {
    return `Missing value for flag "${flag}".`;
  }
  return null;
}

function stripFlags(args: string[]): string[] {
  const positional: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (VALUE_FLAGS.has(arg)) {
      i += 1;
      continue;
    }
    if (arg.startsWith('--')) continue;
    positional.push(arg);
  }
  return positional;
}

function validateFormat(
  command: string,
  rawFormat: string,
  allowed: readonly OutputFormat[]
): string | null {
  if (!allowed.includes(rawFormat as OutputFormat)) {
    return `Unsupported format "${rawFormat}" for "${command}". Expected one of: ${allowed.join(', ')}.`;
  }
  return null;
}

export function formatImpactAsSarif(report: ChangeImpactReport): Record<string, unknown> {
  return {
    $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'RepoGraph',
            informationUri: 'https://github.com/rk0802p/RepoGraph',
            rules: [
              {
                id: 'REPOGRAPH_IMPACT',
                name: 'ChangeImpactDependent',
                shortDescription: { text: 'Downstream file impacted by source change' },
              },
            ],
          },
        },
        results: report.impactedFiles.map((f) => ({
          ruleId: 'REPOGRAPH_IMPACT',
          level: f.relationship === 'direct' && !f.isTypeOnly ? 'warning' : 'note',
          message: {
            text: `Impacted (${f.relationship}, distance ${f.distance}${f.isTypeOnly ? ', type-only' : ''}) via ${f.dependencyChain.join(' -> ')}`,
          },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: f.path },
                region: { startLine: Math.max(1, f.importLine || 1) },
              },
            },
          ],
        })),
      },
    ],
  };
}

function formatAnalysisMarkdown(analysis: RepositoryAnalysis): string {
  const langs = Object.entries(analysis.summary.languages)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
  return [
    `# RepoGraph Analysis: ${analysis.repository}`,
    '',
    `- **Scan ID:** \`${analysis.scanId}\``,
    `- **Files:** ${analysis.summary.totalFiles}`,
    `- **Symbols:** ${analysis.summary.totalSymbols}`,
    `- **Edges:** ${analysis.summary.totalEdges} (cross-package: ${analysis.summary.crossPackageEdges})`,
    `- **Parse Errors:** ${analysis.summary.parseErrors}`,
    `- **Languages:** ${langs || 'none'}`,
  ].join('\n');
}

function formatImpactMarkdown(report: ChangeImpactReport): string {
  const lines = [
    `# Change-Impact Report: \`${report.changedFile}\``,
    '',
    `- **Total Impacted:** ${report.totalImpactedFiles} (direct: ${report.directDependents}, transitive: ${report.transitiveDependents})`,
    '',
    '| File | Relationship | Distance | Import Line | Type-Only |',
    '| :--- | :--- | :---: | :---: | :---: |',
  ];
  for (const f of report.impactedFiles) {
    lines.push(
      `| \`${f.path}\` | ${f.relationship} | ${f.distance} | ${f.importLine} | ${f.isTypeOnly ? 'yes' : 'no'} |`
    );
  }
  return lines.join('\n');
}

function formatDiagnosticsMarkdown(diag: GraphDiagnosticsReport): string {
  const lines = [
    `# Graph Diagnostics`,
    '',
    `- **Nodes:** ${diag.totalNodes}`,
    `- **Edges:** ${diag.totalEdges}`,
    `- **Circular Dependency Cycles:** ${diag.circularDependencies.length}`,
    `- **Orphan Modules:** ${diag.orphanModules.length}`,
    '',
    '## Top Hubs',
    '| File | In | Out | Total |',
    '| :--- | :---: | :---: | :---: |',
  ];
  for (const hub of diag.topHubs) {
    lines.push(`| \`${hub.path}\` | ${hub.inDegree} | ${hub.outDegree} | ${hub.totalDegree} |`);
  }
  return lines.join('\n');
}

export async function runCli(argv: string[]): Promise<CliResult> {
  const command = argv[0];
  const rest = argv.slice(1);

  if (!command || command === '--help' || command === '-h') {
    return {
      exitCode: 0,
      stdout: [
        'RepoGraph CLI',
        '',
        'Usage:',
        '  repograph analyze [path] [--format json|markdown]',
        '  repograph impact <file...> [--repo path | repoPath] [--format json|markdown|sarif]',
        '  repograph diagnostics [path] [--format json|markdown]',
        '  repograph mcp [repoPath]',
      ].join('\n'),
      stderr: '',
    };
  }

  for (const flag of ['--format', '-f', '--repo']) {
    const flagError = validateFlagHasValue(rest, flag);
    if (flagError) {
      return { exitCode: 1, stdout: '', stderr: flagError };
    }
  }

  const rawFormat = parseFlag(rest, '--format') ?? parseFlag(rest, '-f') ?? 'json';
  const format = rawFormat as OutputFormat;
  const positional = stripFlags(rest);

  if (command === 'mcp') {
    const repoPath = positional[0] ?? '.';
    await startMcpStdioServer(repoPath);
    return { exitCode: 0, stdout: '', stderr: '' };
  }

  if (command === 'analyze') {
    const formatError = validateFormat('analyze', rawFormat, ['json', 'markdown']);
    if (formatError) {
      return { exitCode: 1, stdout: '', stderr: formatError };
    }
    const target = positional[0] ?? '.';
    const resolved = await resolveRepository(target);
    if ('error' in resolved) {
      return { exitCode: 1, stdout: '', stderr: resolved.error };
    }
    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository, {
      workspacePackages: resolved.workspacePackages,
      commitSha: resolved.commitSha,
      branch: resolved.branch,
    });
    const stdout =
      format === 'markdown'
        ? formatAnalysisMarkdown(analysis)
        : JSON.stringify(analysis, null, 2);
    return { exitCode: 0, stdout, stderr: '' };
  }

  if (command === 'impact') {
    const formatError = validateFormat('impact', rawFormat, ['json', 'markdown', 'sarif']);
    if (formatError) {
      return { exitCode: 1, stdout: '', stderr: formatError };
    }
    const repoFlag = parseFlag(rest, '--repo');
    let changedFiles: string[];
    let target: string;

    if (repoFlag) {
      changedFiles = positional;
      target = repoFlag;
    } else if (positional.length === 1) {
      target = '.';
      changedFiles = positional;
    } else if (
      positional.length === 2 &&
      (positional[1] === '.' || !/\.[a-z0-9]+$/i.test(positional[1]))
    ) {
      target = positional[1];
      changedFiles = [positional[0]];
    } else if (positional.length >= 2) {
      return {
        exitCode: 1,
        stdout: '',
        stderr:
          'Ambiguous arguments: pass --repo <path> when specifying multiple files (e.g. repograph impact a.ts b.ts --repo .).',
      };
    } else {
      target = '.';
      changedFiles = positional;
    }

    if (changedFiles.length === 0) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: 'Usage: repograph impact <file...> [--repo path]',
      };
    }
    const resolved = await resolveRepository(target);
    if ('error' in resolved) {
      return { exitCode: 1, stdout: '', stderr: resolved.error };
    }
    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository, {
      workspacePackages: resolved.workspacePackages,
      commitSha: resolved.commitSha,
      branch: resolved.branch,
    });
    const impact = analyzeMultiFileChangeImpact(analysis.graph, changedFiles);
    if (!impact.success) {
      return { exitCode: 1, stdout: '', stderr: impact.error };
    }
    const stdout =
      format === 'sarif'
        ? JSON.stringify(formatImpactAsSarif(impact.report), null, 2)
        : format === 'markdown'
          ? formatImpactMarkdown(impact.report)
          : JSON.stringify(impact.report, null, 2);
    return { exitCode: 0, stdout, stderr: '' };
  }

  if (command === 'diagnostics') {
    const formatError = validateFormat('diagnostics', rawFormat, ['json', 'markdown']);
    if (formatError) {
      return { exitCode: 1, stdout: '', stderr: formatError };
    }
    const target = positional[0] ?? '.';
    const resolved = await resolveRepository(target);
    if ('error' in resolved) {
      return { exitCode: 1, stdout: '', stderr: resolved.error };
    }
    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository, {
      workspacePackages: resolved.workspacePackages,
      commitSha: resolved.commitSha,
      branch: resolved.branch,
    });
    const diag = analyzeGraphDiagnostics(analysis.graph);
    const stdout =
      format === 'markdown'
        ? formatDiagnosticsMarkdown(diag)
        : JSON.stringify(diag, null, 2);
    return { exitCode: 0, stdout, stderr: '' };
  }

  return {
    exitCode: 1,
    stdout: '',
    stderr: `Unknown command "${command}". Run "repograph --help" for usage.`,
  };
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runCli(process.argv.slice(2))
    .then((result) => {
      if (result.stdout) process.stdout.write(result.stdout + '\n');
      if (result.stderr) process.stderr.write(result.stderr + '\n');
      process.exit(result.exitCode);
    })
    .catch((err: unknown) => {
      process.stderr.write((err instanceof Error ? err.message : String(err)) + '\n');
      process.exit(1);
    });
}
