export const MARKETPLACE_LISTING_URL = 'https://marketplace.atlassian.com/';
export const PARTNER_KIT_URL = 'https://beardfuellabs.com/partners';
export const CALCULATOR_URL = 'https://beardfuellabs.com/calculator';

export const JIRA_2026_LIMITS = {
  PERMISSION_GRANTS_PER_PERMISSION: 50,
  WORK_TYPES_PER_SPACE: 150,
  FIELDS_PER_SPACE: 700,
} as const;

export interface RawCustomField {
  readonly id: string;
  readonly name: string;
  readonly isLocked?: boolean;
  readonly screensCount?: number;
  readonly lastUsed?: { readonly type?: string };
}

export interface RawSavedFilter {
  readonly id: string;
  readonly name: string;
  readonly jql?: string;
  readonly sharePermissions?: ReadonlyArray<{ readonly type?: string }>;
}

export interface RawPermissionScheme {
  readonly id: number | string;
  readonly name: string;
  readonly permissions?: ReadonlyArray<{
    readonly permission?: string;
    readonly holder?: { readonly type?: string };
  }>;
}

export interface RawProject {
  readonly id: string;
  readonly key?: string;
  readonly name?: string;
  readonly issueTypes?: ReadonlyArray<{ readonly id?: string }>;
}

export interface ExposureRisk {
  readonly id: string;
  readonly name: string;
  readonly kind: 'anonymous_permission_scheme' | 'public_filter' | 'org_wide_filter';
  readonly severity: 'HIGH' | 'MEDIUM';
  readonly detail: string;
}

export interface LimitFinding {
  readonly id: string;
  readonly category: 'PERMISSION_GRANTS' | 'WORK_TYPES_PER_SPACE' | 'FIELDS_PER_SPACE_PRESSURE';
  readonly subject: string;
  readonly current: number;
  readonly limit: number;
  readonly percentOfLimit: number;
  readonly status: 'OK' | 'WARNING' | 'CRITICAL';
}

export interface JiraScanPayload {
  readonly site: string;
  readonly scannedAtIso?: string;
  readonly fields: readonly RawCustomField[];
  readonly filters: readonly RawSavedFilter[];
  readonly permissionSchemes: readonly RawPermissionScheme[];
  readonly projects: readonly RawProject[];
}

export interface JiraScanResult {
  readonly site: string;
  readonly scannedAtIso: string;
  readonly rovoReadiness: 'READY' | 'REVIEW_NEEDED' | 'HIGH_RISK';
  readonly totalCustomFields: number;
  readonly unusedFieldCandidates: number;
  readonly exposures: readonly ExposureRisk[];
  readonly limitFindings: readonly LimitFinding[];
  readonly limitRisksCount: number;
}

export type FetchLike = (
  input: string,
  init?: { readonly headers?: Record<string, string>; readonly signal?: AbortSignal },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}>;

export function normalizeJiraSite(rawSite: string): string {
  const trimmed = rawSite.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!trimmed || /[/\\?#@]/.test(trimmed)) {
    throw new Error(`Invalid Jira Cloud hostname: "${rawSite}"`);
  }
  return trimmed.toLowerCase();
}

export function evaluateScanPayload(payload: JiraScanPayload): JiraScanResult {
  const scannedAtIso = payload.scannedAtIso ?? new Date().toISOString();
  const exposures: ExposureRisk[] = [];

  for (const scheme of payload.permissionSchemes) {
    const anon = (scheme.permissions ?? []).some(
      (p) =>
        p.holder?.type?.toLowerCase() === 'anyone' &&
        (p.permission === 'BROWSE_PROJECTS' || p.permission === 'CREATE_ISSUES'),
    );
    if (anon) {
      exposures.push({
        id: `scheme:${scheme.id}`,
        name: scheme.name,
        kind: 'anonymous_permission_scheme',
        severity: 'HIGH',
        detail: 'Permission scheme grants BROWSE_PROJECTS or CREATE_ISSUES to Anyone.',
      });
    }
  }

  for (const filter of payload.filters) {
    const perms = filter.sharePermissions ?? [];
    if (perms.some((p) => p.type === 'global')) {
      exposures.push({
        id: `filter:${filter.id}`,
        name: filter.name,
        kind: 'public_filter',
        severity: 'HIGH',
        detail: 'Saved JQL filter is shared publicly (global).',
      });
    } else if (perms.some((p) => p.type === 'authenticated')) {
      exposures.push({
        id: `filter:${filter.id}`,
        name: filter.name,
        kind: 'org_wide_filter',
        severity: 'MEDIUM',
        detail: 'Saved JQL filter is shared with all logged-in org users (authenticated).',
      });
    }
  }

  const rovoReadiness: JiraScanResult['rovoReadiness'] = exposures.some(
    (e) => e.severity === 'HIGH',
  )
    ? 'HIGH_RISK'
    : exposures.some((e) => e.severity === 'MEDIUM')
      ? 'REVIEW_NEEDED'
      : 'READY';

  const limitFindings: LimitFinding[] = [];

  // 1. Permission Grants (50 per single permission)
  for (const scheme of payload.permissionSchemes) {
    const permMap = new Map<string, number>();
    for (const grant of scheme.permissions ?? []) {
      if (grant.permission) {
        permMap.set(grant.permission, (permMap.get(grant.permission) ?? 0) + 1);
      }
    }
    let maxGrants = 0;
    let maxPerm = 'PERMISSION';
    for (const [k, count] of permMap.entries()) {
      if (count > maxGrants) {
        maxGrants = count;
        maxPerm = k;
      }
    }
    if (maxGrants >= 35) {
      limitFindings.push({
        id: `limit:perm:${scheme.id}`,
        category: 'PERMISSION_GRANTS',
        subject: `${scheme.name} (${maxPerm})`,
        current: maxGrants,
        limit: JIRA_2026_LIMITS.PERMISSION_GRANTS_PER_PERMISSION,
        percentOfLimit: Math.round(
          (maxGrants / JIRA_2026_LIMITS.PERMISSION_GRANTS_PER_PERMISSION) * 100,
        ),
        status:
          maxGrants >= JIRA_2026_LIMITS.PERMISSION_GRANTS_PER_PERMISSION ? 'CRITICAL' : 'WARNING',
      });
    }
  }

  // 2. Work Types per Space (150 per space)
  for (const proj of payload.projects) {
    const wtCount = Array.isArray(proj.issueTypes) ? proj.issueTypes.length : 0;
    if (wtCount >= 105) {
      limitFindings.push({
        id: `limit:worktypes:${proj.id}`,
        category: 'WORK_TYPES_PER_SPACE',
        subject: proj.key ? `${proj.name ?? proj.key} (${proj.key})` : (proj.name ?? proj.id),
        current: wtCount,
        limit: JIRA_2026_LIMITS.WORK_TYPES_PER_SPACE,
        percentOfLimit: Math.round((wtCount / JIRA_2026_LIMITS.WORK_TYPES_PER_SPACE) * 100),
        status: wtCount >= JIRA_2026_LIMITS.WORK_TYPES_PER_SPACE ? 'CRITICAL' : 'WARNING',
      });
    }
  }

  // 3. Site Custom Field Pressure vs 700-field-per-space cap
  if (payload.fields.length > 0) {
    const count = payload.fields.length;
    limitFindings.push({
      id: 'limit:fields:site-pressure',
      category: 'FIELDS_PER_SPACE_PRESSURE',
      subject: 'Active Custom Fields vs. 700/Space Cap',
      current: count,
      limit: JIRA_2026_LIMITS.FIELDS_PER_SPACE,
      percentOfLimit: Math.round((count / JIRA_2026_LIMITS.FIELDS_PER_SPACE) * 100),
      status:
        count >= JIRA_2026_LIMITS.FIELDS_PER_SPACE
          ? 'CRITICAL'
          : count >= 490
            ? 'WARNING'
            : 'OK',
    });
  }

  // Basic unused custom field estimate (locked / NOT_TRACKED safely excluded)
  const filterJqlBlob = payload.filters.map((f) => (f.jql ?? '').toLowerCase()).join('\n');
  let unusedFieldCandidates = 0;
  for (const field of payload.fields) {
    if (field.isLocked || field.lastUsed?.type === 'NOT_TRACKED') continue;
    const numericId = field.id.replace('customfield_', '');
    const inJql =
      filterJqlBlob.includes(`cf[${numericId}]`) ||
      filterJqlBlob.includes(field.name.toLowerCase());
    if (!inJql && (field.screensCount ?? 0) === 0) {
      unusedFieldCandidates += 1;
    }
  }

  const limitRisksCount = limitFindings.filter((f) => f.status !== 'OK').length;

  return {
    site: payload.site,
    scannedAtIso,
    rovoReadiness,
    totalCustomFields: payload.fields.length,
    unusedFieldCandidates,
    exposures,
    limitFindings,
    limitRisksCount,
  };
}

export async function scanJiraSite(opts: {
  readonly site: string;
  readonly email: string;
  readonly apiToken: string;
  readonly fetchImpl?: FetchLike;
}): Promise<JiraScanResult> {
  const host = normalizeJiraSite(opts.site);
  const fetcher: FetchLike =
    opts.fetchImpl ??
    ((input, init) => fetch(input, init));
  const auth = Buffer.from(`${opts.email}:${opts.apiToken}`).toString('base64');
  const headers = {
    Authorization: `Basic ${auth}`,
    Accept: 'application/json',
  };

  const getJson = async <T>(path: string): Promise<T> => {
    const targetUrl = `https://${host}${path}`;
    const parsed = new URL(targetUrl);
    if (parsed.hostname !== host || parsed.protocol !== 'https:') {
      throw new Error(`Refusing unexpected Jira API target: ${targetUrl}`);
    }
    const res = await fetcher(targetUrl, { headers, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      throw new Error(`Jira API ${path} returned HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  };

  const fields: RawCustomField[] = [];
  for (let startAt = 0, page = 0; page < 10; page++) {
    const data = await getJson<{ values?: RawCustomField[]; isLast?: boolean }>(
      `/rest/api/3/field/search?type=custom&expand=screensCount,lastUsed&startAt=${startAt}&maxResults=50`,
    );
    const batch = data.values ?? [];
    fields.push(...batch);
    if (data.isLast || batch.length === 0) break;
    startAt += batch.length;
  }

  const filters: RawSavedFilter[] = [];
  for (let startAt = 0, page = 0; page < 10; page++) {
    const data = await getJson<{ values?: RawSavedFilter[]; isLast?: boolean }>(
      `/rest/api/3/filter/search?expand=jql,sharePermissions&startAt=${startAt}&maxResults=50`,
    );
    const batch = data.values ?? [];
    filters.push(...batch);
    if (data.isLast || batch.length === 0) break;
    startAt += batch.length;
  }

  const projects: RawProject[] = [];
  for (let startAt = 0, page = 0; page < 4; page++) {
    const data = await getJson<{ values?: RawProject[]; isLast?: boolean }>(
      `/rest/api/3/project/search?expand=issueTypes&startAt=${startAt}&maxResults=50`,
    );
    const batch = data.values ?? [];
    projects.push(...batch);
    if (data.isLast || batch.length === 0) break;
    startAt += batch.length;
  }

  const schemeData = await getJson<{ permissionSchemes?: RawPermissionScheme[] }>(
    '/rest/api/3/permissionscheme?expand=permissions',
  );

  return evaluateScanPayload({
    site: host,
    fields,
    filters,
    permissionSchemes: schemeData.permissionSchemes ?? [],
    projects,
  });
}

export function buildDemoScanResult(): JiraScanResult {
  return evaluateScanPayload({
    site: 'acme-sandbox.atlassian.net',
    scannedAtIso: '2026-12-17T12:00:00.000Z',
    fields: [
      { id: 'customfield_10001', name: 'Sprint', isLocked: true, lastUsed: { type: 'NOT_TRACKED' } },
      { id: 'customfield_10210', name: 'Legacy Vendor Tag', screensCount: 0, lastUsed: { type: 'TRACKED' } },
      { id: 'customfield_10211', name: 'Exec Board Filter Tag', screensCount: 0, lastUsed: { type: 'TRACKED' } },
    ],
    filters: [
      {
        id: '101',
        name: 'Customer Escalations (Public)',
        jql: 'cf[10211] = Tier1',
        sharePermissions: [{ type: 'global' }],
      },
      {
        id: '102',
        name: 'Org Backlog View',
        jql: 'project = CORE',
        sharePermissions: [{ type: 'authenticated' }],
      },
    ],
    permissionSchemes: [
      {
        id: '10000',
        name: 'Legacy Default Scheme',
        permissions: [
          { permission: 'BROWSE_PROJECTS', holder: { type: 'anyone' } },
          ...Array.from({ length: 42 }, () => ({
            permission: 'CREATE_ISSUES',
            holder: { type: 'group' },
          })),
        ],
      },
    ],
    projects: [
      {
        id: '20001',
        key: 'CORE',
        name: 'Core Platform',
        issueTypes: Array.from({ length: 118 }, (_, i) => ({ id: String(i) })),
      },
    ],
  });
}

export function formatTerminalSummary(result: JiraScanResult): string {
  const lines: string[] = [
    `Sentinel Jira Cloud Diagnostic — ${result.site}`,
    `Scanned: ${result.scannedAtIso}`,
    `Rovo AI Permission Readiness: ${result.rovoReadiness}`,
    `Public / Org Exposure Risks: ${result.exposures.length}`,
    `2026 Limit Risks (WARNING/CRITICAL): ${result.limitRisksCount}`,
    `Custom Fields: ${result.totalCustomFields} total · ${result.unusedFieldCandidates} unused candidates`,
    '',
  ];

  if (result.exposures.length > 0) {
    lines.push('Public Exposure Findings:');
    for (const e of result.exposures) {
      lines.push(`  - [${e.severity}] ${e.name} (${e.kind}): ${e.detail}`);
    }
    lines.push('');
  }

  if (result.limitFindings.length > 0) {
    lines.push('2026 Enforced Jira Limits:');
    for (const l of result.limitFindings) {
      lines.push(`  - [${l.status}] ${l.subject}: ${l.current}/${l.limit} (${l.percentOfLimit}%)`);
    }
    lines.push('');
  }

  lines.push(
    'Automated Weekly Monitoring (Runs on Atlassian, zero egress, Free <= 10 users):',
    `  Install on Atlassian Marketplace: ${MARKETPLACE_LISTING_URL}`,
    `  Solution Partner Migration Kit: ${PARTNER_KIT_URL}`,
  );
  return lines.join('\n');
}

export function formatMarkdownReport(result: JiraScanResult): string {
  const lines: string[] = [
    `# Jira Cloud Governance & Rovo Readiness Report — \`${result.site}\``,
    '',
    `- **Rovo AI Readiness:** **${result.rovoReadiness}**`,
    `- **Public Exposure Risks:** ${result.exposures.length}`,
    `- **2026 Limit Risks (WARNING/CRITICAL):** ${result.limitRisksCount}`,
    `- **Unused Custom Field Candidates:** ${result.unusedFieldCandidates} / ${result.totalCustomFields}`,
    '',
    '## Public & Rovo AI Exposure',
  ];

  if (result.exposures.length === 0) {
    lines.push('- No anonymous schemes or public/org-wide JQL filters found.');
  } else {
    for (const e of result.exposures) {
      lines.push(`- **[${e.severity}]** \`${e.name}\` (\`${e.kind}\`): ${e.detail}`);
    }
  }

  lines.push('', '## 2026 Jira Cloud Limits Status');
  if (result.limitFindings.length === 0) {
    lines.push('- No spaces or schemes near configured limits.');
  } else {
    for (const l of result.limitFindings) {
      lines.push(`- **[${l.status}]** ${l.subject}: **${l.current}/${l.limit}** (${l.percentOfLimit}%)`);
    }
  }

  lines.push(
    '',
    '---',
    `Generated by \`sentinel-jira-check\` (100% local read-only scan). Enable continuous weekly drift alerts natively inside Jira via [Atlassian Marketplace](${MARKETPLACE_LISTING_URL}) or see our [Solution Partner Migration Kit](${PARTNER_KIT_URL}).`,
  );

  return lines.join('\n');
}

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function computeHealthScore(result: JiraScanResult): number {
  let score = 100;
  for (const exposure of result.exposures) {
    score -= exposure.severity === 'HIGH' ? 25 : 10;
  }
  for (const finding of result.limitFindings) {
    if (finding.status === 'CRITICAL') {
      score -= 20;
    } else if (finding.status === 'WARNING') {
      score -= 10;
    }
  }
  return Math.max(0, Math.min(100, score));
}

export function evaluateExitCode(
  result: JiraScanResult,
  opts: { failOnCritical?: boolean; failOnHigh?: boolean },
): number {
  const hasCriticalLimit = result.limitFindings.some((f) => f.status === 'CRITICAL');
  const hasWarningLimit = result.limitFindings.some((f) => f.status === 'WARNING');

  if (opts.failOnCritical && (result.rovoReadiness === 'HIGH_RISK' || hasCriticalLimit)) {
    return 2;
  }

  if (
    opts.failOnHigh &&
    (result.rovoReadiness === 'HIGH_RISK' ||
      result.rovoReadiness === 'REVIEW_NEEDED' ||
      hasCriticalLimit ||
      hasWarningLimit)
  ) {
    return 2;
  }

  return 0;
}

export function formatGitHubSummary(result: JiraScanResult): string {
  const healthScore = computeHealthScore(result);
  const lines: string[] = [
    `## Sentinel Jira Cloud Check — \`${escapeMdCell(result.site)}\``,
    '',
    `| Metric | Value |`,
    `| --- | --- |`,
    `| **Health Score** | **${healthScore}/100** |`,
    `| **Rovo AI Readiness** | **${result.rovoReadiness}** |`,
    `| **Exposure Risks** | ${result.exposures.length} |`,
    `| **2026 Limit Risks (WARNING/CRITICAL)** | ${result.limitRisksCount} |`,
    `| **Unused Custom Field Candidates** | ${result.unusedFieldCandidates} / ${result.totalCustomFields} |`,
    `| **Scanned At** | \`${result.scannedAtIso}\` |`,
    '',
    '### 2026 Enforced Jira Cloud Limits',
    '',
    '| Status | Subject | Current / Limit | % of Limit |',
    '| --- | --- | --- | --- |',
  ];

  if (result.limitFindings.length === 0) {
    lines.push('| OK | No spaces or schemes near configured limits | 0 / 0 | 0% |');
  } else {
    for (const l of result.limitFindings) {
      lines.push(
        `| **${l.status}** | ${escapeMdCell(l.subject)} | ${l.current} / ${l.limit} | ${l.percentOfLimit}% |`,
      );
    }
  }

  lines.push(
    '',
    '### Rovo AI & Public Exposure Risks',
    '',
    '| Severity | Name | Kind | Detail |',
    '| --- | --- | --- | --- |',
  );

  if (result.exposures.length === 0) {
    lines.push('| READY | None detected | — | No anonymous schemes or public/org-wide JQL filters found. |');
  } else {
    for (const e of result.exposures) {
      lines.push(
        `| **${e.severity}** | ${escapeMdCell(e.name)} | \`${e.kind}\` | ${escapeMdCell(e.detail)} |`,
      );
    }
  }

  lines.push(
    '',
    '---',
    `Estimate your cleanup ROI and 2026 limit headroom with the [Sentinel Jira Limits & Governance Calculator](${CALCULATOR_URL}).`,
  );

  return lines.join('\n');
}

interface SarifRule {
  readonly id: string;
  readonly shortDescription: { readonly text: string };
  readonly helpUri: string;
}

interface SarifResultItem {
  readonly ruleId: string;
  readonly level: 'error' | 'warning';
  readonly message: { readonly text: string };
  readonly locations: ReadonlyArray<{
    readonly physicalLocation: {
      readonly artifactLocation: { readonly uri: string };
    };
  }>;
}

const EXPOSURE_SARIF_RULES: Record<ExposureRisk['kind'], SarifRule> = {
  anonymous_permission_scheme: {
    id: 'rovo/anonymous_permission_scheme',
    shortDescription: {
      text: 'Anonymous permission scheme grants public access (Rovo AI exposure risk)',
    },
    helpUri: 'https://beardfuellabs.com/rovo-readiness',
  },
  public_filter: {
    id: 'rovo/public_filter',
    shortDescription: {
      text: 'Saved JQL filter is shared globally with the public (Rovo AI exposure risk)',
    },
    helpUri: 'https://beardfuellabs.com/rovo-readiness',
  },
  org_wide_filter: {
    id: 'rovo/org_wide_filter',
    shortDescription: {
      text: 'Saved JQL filter is shared org-wide with all authenticated users',
    },
    helpUri: 'https://beardfuellabs.com/rovo-readiness',
  },
};

const LIMIT_SARIF_RULES: Record<LimitFinding['category'], SarifRule> = {
  PERMISSION_GRANTS: {
    id: 'limit/permission_grants',
    shortDescription: {
      text: 'Permission scheme approaches or exceeds 2026 limit of 50 grants per permission',
    },
    helpUri: 'https://beardfuellabs.com/limits-2026',
  },
  WORK_TYPES_PER_SPACE: {
    id: 'limit/work_types_per_space',
    shortDescription: {
      text: 'Space approaches or exceeds 2026 limit of 150 work types per space',
    },
    helpUri: 'https://beardfuellabs.com/limits-2026',
  },
  FIELDS_PER_SPACE_PRESSURE: {
    id: 'limit/fields_per_space_pressure',
    shortDescription: {
      text: 'Active custom fields approach or exceed 2026 limit of 700 fields per space',
    },
    helpUri: 'https://beardfuellabs.com/limits-2026',
  },
};

export function formatSarifReport(result: JiraScanResult, toolVersion = '0.3.0'): string {
  const rulesMap = new Map<string, SarifRule>();
  const results: SarifResultItem[] = [];

  for (const exposure of result.exposures) {
    const rule = EXPOSURE_SARIF_RULES[exposure.kind];
    if (!rulesMap.has(rule.id)) {
      rulesMap.set(rule.id, rule);
    }
    results.push({
      ruleId: rule.id,
      level: exposure.severity === 'HIGH' ? 'error' : 'warning',
      message: {
        text: `[${exposure.severity}] ${exposure.name} (${result.site}): ${exposure.detail}`,
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: 'jira-cloud-config' },
          },
        },
      ],
    });
  }

  for (const finding of result.limitFindings) {
    if (finding.status === 'OK') continue;
    const rule = LIMIT_SARIF_RULES[finding.category];
    if (!rulesMap.has(rule.id)) {
      rulesMap.set(rule.id, rule);
    }
    results.push({
      ruleId: rule.id,
      level: finding.status === 'CRITICAL' ? 'error' : 'warning',
      message: {
        text: `[${finding.status}] ${finding.subject} (${result.site}): ${finding.current}/${finding.limit} (${finding.percentOfLimit}% of 2026 enforced Jira Cloud limit).`,
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: 'jira-cloud-config' },
          },
        },
      ],
    });
  }

  const sarif = {
    $schema:
      'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/sarif-2.1/schema/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'sentinel-jira-check',
            version: toolVersion,
            informationUri: 'https://beardfuellabs.com/cli',
            rules: Array.from(rulesMap.values()),
          },
        },
        results,
      },
    ],
  };

  return JSON.stringify(sarif, null, 2);
}

