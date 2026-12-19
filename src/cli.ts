#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import {
  buildDemoScanResult,
  evaluateExitCode,
  formatGitHubSummary,
  formatMarkdownReport,
  formatSarifReport,
  formatTerminalSummary,
  scanJiraSite,
} from './index.js';

function getPackageVersion(): string {
  const pkgRaw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  const pkg = JSON.parse(pkgRaw) as { version?: string };
  return pkg.version ?? '0.3.0';
}

function getArg(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--version') || args.includes('-v')) {
    console.log(getPackageVersion());
    return;
  }

  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      [
        `sentinel-jira-check v${getPackageVersion()} — Read-only Jira Cloud Rovo AI & 2026 Limits Diagnostic`,
        '',
        'Usage:',
        '  sentinel-jira-check --site your-site.atlassian.net --email you@co.com --token <API_TOKEN> [options]',
        '  sentinel-jira-check --demo [options]',
        '',
        'Options:',
        '  --demo               Run against built-in synthetic sandbox payload (no credentials)',
        '  --markdown           Output Markdown report to stdout',
        '  --json               Output JSON report to stdout',
        '  --sarif              Output SARIF v2.1.0 JSON report to stdout (GitHub Code Scanning)',
        '  --github-summary     Append Markdown Job Summary to GITHUB_STEP_SUMMARY (and stdout if no --json/--markdown/--sarif)',
        '  --fail-on-critical   Exit with code 2 on HIGH_RISK Rovo readiness or CRITICAL limit finding',
        '  --fail-on-high       Exit with code 2 on HIGH_RISK/REVIEW_NEEDED Rovo readiness or CRITICAL/WARNING limit finding',
        '  -v, --version        Print CLI version and exit',
        '  -h, --help           Show this help message',
        '',
        'Env vars supported: JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN, GITHUB_STEP_SUMMARY',
      ].join('\n'),
    );
    return;
  }

  const isDemo = args.includes('--demo');
  const isJson = args.includes('--json');
  const isMarkdown = args.includes('--markdown');
  const isSarif = args.includes('--sarif');
  const isGitHubSummary = args.includes('--github-summary');
  const failOnCritical = args.includes('--fail-on-critical');
  const failOnHigh = args.includes('--fail-on-high');

  const result = isDemo
    ? buildDemoScanResult()
    : await (async () => {
        const site = getArg(args, '--site') ?? process.env.JIRA_SITE ?? '';
        const email = getArg(args, '--email') ?? process.env.JIRA_EMAIL ?? '';
        const apiToken = getArg(args, '--token') ?? process.env.JIRA_API_TOKEN ?? '';
        if (!site || !email || !apiToken) {
          console.error(
            'Error: provide --site, --email, and --token (or JIRA_SITE / JIRA_EMAIL / JIRA_API_TOKEN), or pass --demo.',
          );
          process.exit(2);
        }
        return scanJiraSite({ site, email, apiToken });
      })();

  if (isGitHubSummary) {
    const summary = formatGitHubSummary(result);
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
      appendFileSync(summaryPath, `${summary}\n`, 'utf8');
    }
    if (!isJson && !isMarkdown && !isSarif) {
      console.log(summary);
    }
  }

  if (isSarif) {
    console.log(formatSarifReport(result, getPackageVersion()));
  } else if (isJson) {
    console.log(JSON.stringify(result, null, 2));
  } else if (isMarkdown) {
    console.log(formatMarkdownReport(result));
  } else if (!isGitHubSummary) {
    console.log(formatTerminalSummary(result));
  }

  const exitCode = evaluateExitCode(result, { failOnCritical, failOnHigh });
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

main().catch((err) => {
  console.error('sentinel-jira-check failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
