#!/usr/bin/env node
import {
  buildDemoScanResult,
  formatMarkdownReport,
  formatTerminalSummary,
  scanJiraSite,
} from './index.js';

function getArg(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      [
        'sentinel-jira-check — Read-only Jira Cloud Rovo AI & 2026 Limits Diagnostic',
        '',
        'Usage:',
        '  sentinel-jira-check --site your-site.atlassian.net --email you@co.com --token <API_TOKEN>',
        '  sentinel-jira-check --demo [--markdown | --json]',
        '',
        'Env vars supported: JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN',
      ].join('\n'),
    );
    return;
  }

  const isDemo = args.includes('--demo');
  const isJson = args.includes('--json');
  const isMarkdown = args.includes('--markdown');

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

  if (isJson) {
    console.log(JSON.stringify(result, null, 2));
  } else if (isMarkdown) {
    console.log(formatMarkdownReport(result));
  } else {
    console.log(formatTerminalSummary(result));
  }
}

main().catch((err) => {
  console.error('sentinel-jira-check failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
