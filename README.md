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

# Demo output in Markdown, JSON, or SARIF v2.1.0
npx sentinel-jira-check --demo --markdown
npx sentinel-jira-check --demo --json
npx sentinel-jira-check --demo --sarif > sentinel-jira-check.sarif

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

## CLI Flags (`v0.3.0`)

| Flag | Description |
| --- | --- |
| `--site <host>` | Jira Cloud hostname (e.g., `your-site.atlassian.net`). Env: `JIRA_SITE`. |
| `--email <email>` | Atlassian account email for HTTP Basic Auth. Env: `JIRA_EMAIL`. |
| `--token <token>` | Atlassian API token for HTTP Basic Auth. Env: `JIRA_API_TOKEN`. |
| `--demo` | Run against built-in synthetic sandbox payload (no credentials required). |
| `--markdown` | Output Markdown report to stdout. |
| `--json` | Output structured JSON report to stdout. |
| `--sarif` | Output valid SARIF v2.1.0 JSON to stdout for GitHub Code Scanning (actionable findings only; `OK` limit checks omitted). |
| `--github-summary` | Append a Markdown Job Summary report to `GITHUB_STEP_SUMMARY` (and stdout if neither `--json`, `--markdown`, nor `--sarif` is set). |
| `--fail-on-critical` | Exit with code `2` when Rovo readiness is `HIGH_RISK` or any 2026 limit finding is `CRITICAL`. |
| `--fail-on-high` | Exit with code `2` when Rovo readiness is `HIGH_RISK`/`REVIEW_NEEDED` or any 2026 limit finding is `CRITICAL`/`WARNING`. |
| `-v`, `--version` | Print CLI version (`0.3.0`) and exit `0`. |
| `-h`, `--help` | Print usage help and exit `0`. |

## GitHub Actions CI Gate

Add a scheduled or PR-triggered Jira Cloud governance gate with an automatic Job Summary table:

```yaml
name: Jira Cloud Governance Gate

on:
  schedule:
    - cron: '0 13 * * 1' # Mondays 13:00 UTC
  workflow_dispatch:

jobs:
  jira-audit:
    runs-on: ubuntu-latest
    steps:
      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Run Sentinel Jira Cloud Diagnostic
        env:
          JIRA_SITE: ${{ secrets.JIRA_SITE }}
          JIRA_EMAIL: ${{ secrets.JIRA_EMAIL }}
          JIRA_API_TOKEN: ${{ secrets.JIRA_API_TOKEN }}
        run: npx --yes sentinel-jira-check@0.3.0 --fail-on-critical --github-summary
```

When `--fail-on-critical` (or `--fail-on-high`) triggers, the step exits with code `2` after flushing the Markdown summary to `$GITHUB_STEP_SUMMARY`. Combine `--github-summary` with `--sarif`, `--json`, or `--markdown` to keep stdout clean for artifact redirection while still publishing the Job Summary.

## GitHub Code Scanning (SARIF v2.1.0)

Upload Rovo AI exposure risks (`HIGH` -> `error`, `MEDIUM` -> `warning`) and 2026 limit alerts (`CRITICAL` -> `error`, `WARNING` -> `warning`) directly to your repository's **Security → Code scanning** tab:

```yaml
name: Jira Cloud Code Scanning

on:
  schedule:
    - cron: '0 13 * * 1' # Mondays 13:00 UTC
  workflow_dispatch:

permissions:
  security-events: write

jobs:
  jira-sarif:
    runs-on: ubuntu-latest
    steps:
      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Generate SARIF report
        env:
          JIRA_SITE: ${{ secrets.JIRA_SITE }}
          JIRA_EMAIL: ${{ secrets.JIRA_EMAIL }}
          JIRA_API_TOKEN: ${{ secrets.JIRA_API_TOKEN }}
        run: npx --yes sentinel-jira-check@0.3.0 --sarif --github-summary > sentinel-jira-check.sarif

      - name: Upload SARIF to GitHub Code Scanning
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: sentinel-jira-check.sarif
          category: sentinel-jira-check
```

## Use as a GitHub Action

Run `sentinel-jira-check` directly as a reusable composite GitHub Action (`action.yml`) with optional SARIF upload to GitHub Code Scanning:

```yaml
name: Jira Cloud Governance Scan

on:
  schedule:
    - cron: '0 13 * * 1' # Mondays 13:00 UTC
  workflow_dispatch:

permissions:
  contents: read
  security-events: write

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - name: Run sentinel-jira-check
        uses: flg8tr/sentinel-jira-check@main
        with:
          jira-site: ${{ secrets.JIRA_SITE }}
          jira-email: ${{ secrets.JIRA_EMAIL }}
          jira-api-token: ${{ secrets.JIRA_API_TOKEN }}
          sarif-file: sentinel-jira-check.sarif
          fail-on-critical: 'false'
          github-summary: 'true'

      - name: Upload SARIF to GitHub Code Scanning
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: sentinel-jira-check.sarif
          category: sentinel-jira-check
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

- **2026 Enforced Jira Limits Guide:** https://beardfuellabs.com/limits-2026
- **Rovo AI Exposure Readiness Guide:** https://beardfuellabs.com/rovo-readiness
- **Jira Limits & Governance Calculator:** https://beardfuellabs.com/calculator
- **CLI Documentation & Guide:** https://beardfuellabs.com/cli
- **Solution Partner Migration Kit:** https://beardfuellabs.com/partners

For automated weekly drift detection running natively inside Atlassian's zero-egress security perimeter (`Runs on Atlassian`, Free for `0–10` users), see **Sentinel Governance, Limits & Rovo Readiness Auditor** on the [Atlassian Marketplace](https://marketplace.atlassian.com/).

## License

[MIT](./LICENSE) — Copyright (c) 2026 Sentinel Forge Co.
