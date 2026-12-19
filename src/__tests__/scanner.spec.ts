import { describe, expect, it } from 'vitest';
import {
  buildDemoScanResult,
  evaluateScanPayload,
  formatMarkdownReport,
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
});
