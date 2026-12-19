import { describe, expect, it } from 'vitest';
import {
  buildDemoScanResult,
  evaluateExitCode,
  evaluateScanPayload,
  formatGitHubSummary,
  formatMarkdownReport,
  formatSarifReport,
  formatTerminalSummary,
  scanJiraSite,
  type FetchLike,
} from '../index.js';

describe('@sentinel-forge/jira-check scanner', () => {
  it('flags HIGH_RISK Rovo exposure and 2026 limit caps cleanly', () => {
    const res = evaluateScanPayload({
      site: 'example.atlassian.net',
      scannedAtIso: '2026-12-17T12:00:00.000Z',
      fields: [
        { id: 'customfield_10001', name: 'Locked App Field', isLocked: true, screensCount: 0 },
        { id: 'customfield_10002', name: 'JQL Used Field', screensCount: 0, lastUsed: { type: 'TRACKED' } },
        { id: 'customfield_10003', name: 'Dead Field', screensCount: 0, lastUsed: { type: 'TRACKED' } },
      ],
      filters: [
        {
          id: '10',
          name: 'Public Escalations',
          jql: 'cf[10002] = Urgent',
          sharePermissions: [{ type: 'global' }],
        },
      ],
      permissionSchemes: [
        {
          id: '1',
          name: 'Bloated Default',
          permissions: Array.from({ length: 50 }, () => ({
            permission: 'BROWSE_PROJECTS',
            holder: { type: 'group' },
          })),
        },
      ],
      projects: [
        {
          id: 'p1',
          key: 'OPS',
          name: 'Operations',
          issueTypes: Array.from({ length: 150 }, (_, idx) => ({ id: String(idx) })),
        },
      ],
    });

    expect(res.rovoReadiness).toBe('HIGH_RISK');
    expect(res.unusedFieldCandidates).toBe(1);
    expect(res.limitRisksCount).toBe(2);
    expect(res.limitFindings.find((l) => l.category === 'PERMISSION_GRANTS')?.status).toBe('CRITICAL');
    expect(res.limitFindings.find((l) => l.category === 'WORK_TYPES_PER_SPACE')?.status).toBe('CRITICAL');
  });

  it('transitions Rovo readiness between REVIEW_NEEDED and READY accurately', () => {
    const review = evaluateScanPayload({
      site: 'org.atlassian.net',
      fields: [],
      filters: [{ id: '1', name: 'Org View', sharePermissions: [{ type: 'authenticated' }] }],
      permissionSchemes: [],
      projects: [],
    });
    expect(review.rovoReadiness).toBe('REVIEW_NEEDED');

    const ready = evaluateScanPayload({
      site: 'clean.atlassian.net',
      fields: [],
      filters: [{ id: '2', name: 'Team Private', sharePermissions: [{ type: 'group' }] }],
      permissionSchemes: [],
      projects: [],
    });
    expect(ready.rovoReadiness).toBe('READY');
  });

  it('scans only the requested Jira Cloud host using injected read-only fetch', async () => {
    const calledUrls: string[] = [];
    const mockFetch: FetchLike = async (url) => {
      calledUrls.push(url);
      if (url.includes('/rest/api/3/field/search')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { isLast: true, values: [{ id: 'customfield_10', name: 'Old', screensCount: 0 }] };
          },
        };
      }
      if (url.includes('/rest/api/3/filter/search')) {
        return { ok: true, status: 200, async json() { return { isLast: true, values: [] }; } };
      }
      if (url.includes('/rest/api/3/project/search')) {
        return {
          ok: true,
          status: 200,
          async json() { return { isLast: true, values: [{ id: '1', key: 'APP', issueTypes: [{ id: '1' }] }] }; },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() { return { permissionSchemes: [] }; },
      };
    };

    const result = await scanJiraSite({
      site: 'https://test-team.atlassian.net/',
      email: 'admin@test-team.com',
      apiToken: 'fake-token',
      fetchImpl: mockFetch,
    });

    expect(result.site).toBe('test-team.atlassian.net');
    expect(calledUrls.length).toBe(4);
    expect(calledUrls.every((u) => u.startsWith('https://test-team.atlassian.net/rest/api/3/'))).toBe(
      true,
    );
  });

  it('renders clean demo terminal and Markdown reports with partner & Marketplace links', () => {
    const demo = buildDemoScanResult();
    expect(demo.rovoReadiness).toBe('HIGH_RISK');
    expect(formatTerminalSummary(demo)).toContain('Rovo AI Permission Readiness: HIGH_RISK');
    expect(formatMarkdownReport(demo)).toContain('Solution Partner Migration Kit');
  });

  it('evaluates CI gate exit codes for critical, high/warning, review-needed, and clean results', () => {
    const clean = evaluateScanPayload({
      site: 'clean.atlassian.net',
      fields: [{ id: 'customfield_1', name: 'Area', screensCount: 1 }],
      filters: [{ id: '1', name: 'Team Filter', sharePermissions: [{ type: 'group' }] }],
      permissionSchemes: [],
      projects: [{ id: 'p1', key: 'CORE', issueTypes: [{ id: '1' }] }],
    });

    const reviewOnly = evaluateScanPayload({
      site: 'review.atlassian.net',
      fields: [],
      filters: [{ id: '1', name: 'Org Filter', sharePermissions: [{ type: 'authenticated' }] }],
      permissionSchemes: [],
      projects: [],
    });

    const warningLimitOnly = evaluateScanPayload({
      site: 'warn.atlassian.net',
      fields: [],
      filters: [],
      permissionSchemes: [],
      projects: [
        {
          id: 'p1',
          key: 'BIG',
          name: 'Big Project',
          issueTypes: Array.from({ length: 120 }, (_, idx) => ({ id: String(idx) })),
        },
      ],
    });

    const criticalLimitOnly = evaluateScanPayload({
      site: 'crit.atlassian.net',
      fields: [],
      filters: [],
      permissionSchemes: [
        {
          id: 's1',
          name: 'Full Scheme',
          permissions: Array.from({ length: 50 }, () => ({
            permission: 'EDIT_ISSUES',
            holder: { type: 'group' },
          })),
        },
      ],
      projects: [],
    });

    const highRiskOnly = evaluateScanPayload({
      site: 'risk.atlassian.net',
      fields: [],
      filters: [{ id: '1', name: 'Global Filter', sharePermissions: [{ type: 'global' }] }],
      permissionSchemes: [],
      projects: [],
    });

    // No gate flags enabled -> always 0
    expect(evaluateExitCode(highRiskOnly, {})).toBe(0);
    expect(evaluateExitCode(criticalLimitOnly, {})).toBe(0);

    // --fail-on-critical
    expect(evaluateExitCode(clean, { failOnCritical: true })).toBe(0);
    expect(evaluateExitCode(reviewOnly, { failOnCritical: true })).toBe(0);
    expect(evaluateExitCode(warningLimitOnly, { failOnCritical: true })).toBe(0);
    expect(evaluateExitCode(criticalLimitOnly, { failOnCritical: true })).toBe(2);
    expect(evaluateExitCode(highRiskOnly, { failOnCritical: true })).toBe(2);

    // --fail-on-high
    expect(evaluateExitCode(clean, { failOnHigh: true })).toBe(0);
    expect(evaluateExitCode(reviewOnly, { failOnHigh: true })).toBe(2);
    expect(evaluateExitCode(warningLimitOnly, { failOnHigh: true })).toBe(2);
    expect(evaluateExitCode(criticalLimitOnly, { failOnHigh: true })).toBe(2);
    expect(evaluateExitCode(highRiskOnly, { failOnHigh: true })).toBe(2);
  });

  it('formats a crisp GitHub Actions Job Summary Markdown report', () => {
    const demo = buildDemoScanResult();
    const summary = formatGitHubSummary(demo);

    expect(summary).toContain('## Sentinel Jira Cloud Check — `acme-sandbox.atlassian.net`');
    expect(summary).toContain('| **Health Score** | **20/100** |');
    expect(summary).toContain('| **Rovo AI Readiness** | **HIGH_RISK** |');
    expect(summary).toContain('### 2026 Enforced Jira Cloud Limits');
    expect(summary).toContain('| **WARNING** | Core Platform (CORE) | 118 / 150 | 79% |');
    expect(summary).toContain('### Rovo AI & Public Exposure Risks');
    expect(summary).toContain('| **HIGH** | Legacy Default Scheme | `anonymous_permission_scheme` |');
    expect(summary).toContain('https://beardfuellabs.com/calculator');

    const clean = evaluateScanPayload({
      site: 'pipe|site.atlassian.net',
      scannedAtIso: '2026-12-19T00:00:00.000Z',
      fields: [],
      filters: [],
      permissionSchemes: [],
      projects: [],
    });
    const cleanSummary = formatGitHubSummary(clean);
    expect(cleanSummary).toContain('pipe\\|site.atlassian.net');
    expect(cleanSummary).toContain('| **Health Score** | **100/100** |');
    expect(cleanSummary).toContain('| **Rovo AI Readiness** | **READY** |');
    expect(cleanSummary).toContain('| OK | No spaces or schemes near configured limits | 0 / 0 | 0% |');
    expect(cleanSummary).toContain('| READY | None detected | — |');
  });

  it('formats valid SARIF v2.1.0 JSON for GitHub Code Scanning with deduplicated rules and actionable findings only', () => {
    const demo = buildDemoScanResult();
    const raw = formatSarifReport(demo, '0.3.0');
    const sarif = JSON.parse(raw) as {
      $schema: string;
      version: string;
      runs: Array<{
        tool: {
          driver: {
            name: string;
            version: string;
            informationUri: string;
            rules: Array<{ id: string; shortDescription: { text: string }; helpUri: string }>;
          };
        };
        results: Array<{
          ruleId: string;
          level: string;
          message: { text: string };
          locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }>;
        }>;
      }>;
    };

    expect(sarif.$schema).toBe(
      'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/sarif-2.1/schema/sarif-schema-2.1.0.json',
    );
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs).toHaveLength(1);

    const run = sarif.runs[0]!;
    expect(run.tool.driver.name).toBe('sentinel-jira-check');
    expect(run.tool.driver.version).toBe('0.3.0');
    expect(run.tool.driver.informationUri).toBe('https://beardfuellabs.com/cli');

    // Demo has 3 exposures (2 HIGH, 1 MEDIUM) + 2 WARNING limits + 1 OK limit (omitted) => 5 actionable results
    expect(run.results).toHaveLength(5);
    expect(run.results.filter((r) => r.level === 'error')).toHaveLength(2);
    expect(run.results.filter((r) => r.level === 'warning')).toHaveLength(3);
    expect(run.results.some((r) => r.ruleId === 'limit/fields_per_space_pressure')).toBe(false);

    for (const item of run.results) {
      expect(item.locations[0]?.physicalLocation.artifactLocation.uri).toBe('jira-cloud-config');
      expect(item.message.text.length).toBeGreaterThan(0);
    }

    expect(run.tool.driver.rules).toHaveLength(5);
    for (const rule of run.tool.driver.rules) {
      expect(rule.shortDescription.text.length).toBeGreaterThan(0);
      expect(
        rule.helpUri === 'https://beardfuellabs.com/rovo-readiness' ||
          rule.helpUri === 'https://beardfuellabs.com/limits-2026',
      ).toBe(true);
    }
    expect(formatTerminalSummary(demo)).toContain('https://beardfuellabs.com/partners');
    expect(formatMarkdownReport(demo)).toContain('https://beardfuellabs.com/partners');

    // Deduplication and CRITICAL -> error level mapping
    const duplicateAndCritical = evaluateScanPayload({
      site: 'dup.atlassian.net',
      fields: Array.from({ length: 700 }, (_, idx) => ({
        id: `customfield_${idx}`,
        name: `Field ${idx}`,
      })),
      filters: [
        { id: '1', name: 'Global A', sharePermissions: [{ type: 'global' }] },
        { id: '2', name: 'Global B', sharePermissions: [{ type: 'global' }] },
      ],
      permissionSchemes: [],
      projects: [],
    });
    const dupSarif = JSON.parse(formatSarifReport(duplicateAndCritical)) as typeof sarif;
    const dupRun = dupSarif.runs[0]!;
    expect(dupRun.results).toHaveLength(3);
    expect(dupRun.results.every((r) => r.level === 'error')).toBe(true);
    expect(dupRun.tool.driver.rules.map((r) => r.id)).toEqual([
      'rovo/public_filter',
      'limit/fields_per_space_pressure',
    ]);

    // Clean scan (including an OK fields pressure entry) produces 0 SARIF results and 0 rules
    const clean = evaluateScanPayload({
      site: 'clean.atlassian.net',
      fields: [{ id: 'customfield_1', name: 'Area', screensCount: 1 }],
      filters: [{ id: '1', name: 'Team Filter', sharePermissions: [{ type: 'group' }] }],
      permissionSchemes: [],
      projects: [{ id: 'p1', key: 'CORE', issueTypes: [{ id: '1' }] }],
    });
    const cleanSarif = JSON.parse(formatSarifReport(clean)) as typeof sarif;
    expect(cleanSarif.runs[0]!.results).toHaveLength(0);
    expect(cleanSarif.runs[0]!.tool.driver.rules).toHaveLength(0);
  });
});
