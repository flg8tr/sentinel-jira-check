# `sentinel-jira-check`

Free, open-source (MIT), zero-dependency CLI diagnostic for **Jira Cloud Rovo AI Exposure Readiness**, **Atlassian's 2026 Enforced Data Limits**, and unused custom field hygiene.

## Why It Exists

Before turning on Atlassian Rovo AI or migrating sprawling Jira Cloud sites, admins and Solution Partners need a fast, read-only baseline without granting third-party data egress:

- **Zero External Telemetry & Zero Runtime Dependencies:** Built strictly with Node.js 22+ built-ins (`fetch`, `Buffer`, `URL`, `AbortSignal`). Connects directly and exclusively from your machine to `https://<your-site>.atlassian.net/rest/api/3/*` over read-only HTTPS `GET`.
- **Rovo AI Permission Guard:** Flags anonymous `Anyone` permission schemes (`BROWSE_PROJECTS` / `CREATE_ISSUES`), globally public saved JQL filters (`global`), and org-wide saved filters (`authenticated`) that can expose sensitive issues to AI indexing.
- **2026 Enforced Jira Cloud Limits Radar:**
  - **Permission grants per single permission:** `50` max (flags `WARNING` at `>= 35`, `CRITICAL` at `>= 50`)
  - **Work types (issue types) per space:** `150` max (flags `WARNING` at `>= 105`, `CRITICAL` at `>= 150`)
  - **Active custom fields vs. space ceiling:** `700` max (flags `WARNING` at `>= 490`, `CRITICAL` at `>= 700`)
- **Unused Custom Field Candidates:** Identifies unlocked, tracked custom fields with `0` screens and no matching references in saved JQL filters (`cf[<id>]` or field name).

## Read-Only Jira REST API Endpoints Used

All requests use HTTP Basic Auth with your Atlassian email and API token against your exact normalized hostname (`https://<your-site>.atlassian.net`):

- `GET /rest/api/3/field/search?type=custom&expand=screensCount,lastUsed`
- `GET /rest/api/3/filter/search?expand=jql,sharePermissions`
- `GET /rest/api/3/project/search?expand=issueTypes`
- `GET /rest/api/3/permissionscheme?expand=permissions`

No write, update, delete, or external telemetry calls are ever made.

## Requirements

- Node.js `>= 22.0.0`

## Quick Start

```bash
# Instant offline demo report (no credentials required)
npx sentinel-jira-check --demo

# Demo output in Markdown or JSON
npx sentinel-jira-check --demo --markdown
npx sentinel-jira-check --demo --json

# Live read-only scan of your Jira Cloud site (flags)
npx sentinel-jira-check \
  --site your-site.atlassian.net \
  --email you@company.com \
  --token "<API_TOKEN>"

# Live read-only scan via environment variables exported to Markdown
JIRA_SITE="your-site.atlassian.net" \
JIRA_EMAIL="you@company.com" \
JIRA_API_TOKEN="<API_TOKEN>" \
npx sentinel-jira-check --markdown > jira-audit.md
```

## Run From Source

```bash
git clone https://github.com/flg8tr/sentinel-jira-check.git
cd sentinel-jira-check
npm install
npm run build
npm run typecheck
npm test
node dist/cli.js --demo
```

## Output Statuses

- **Rovo AI Readiness:** `READY` | `REVIEW_NEEDED` (org-wide filters found) | `HIGH_RISK` (anonymous scheme or globally public filter found)
- **2026 Limit Findings:** `OK` | `WARNING` (`>= 70%` of limit) | `CRITICAL` (`>= 100%` of limit)

## Resources & Related Tools

- **CLI Documentation & Guide:** https://flg8tr.github.io/sentinel-forge-legal/cli.html
- **Jira Limits & Governance Calculator:** https://flg8tr.github.io/sentinel-forge-legal/calculator.html
- **Solution Partner Migration Kit:** https://flg8tr.github.io/sentinel-forge-legal/partners.html

For automated weekly drift detection running natively inside Atlassian's zero-egress security perimeter (`Runs on Atlassian`, Free for `0–10` users), see **Sentinel Governance, Limits & Rovo Readiness Auditor** on the [Atlassian Marketplace](https://marketplace.atlassian.com/).

## License

[MIT](./LICENSE) — Copyright (c) 2026 Sentinel Forge Co.
