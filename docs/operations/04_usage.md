# Usage reports

On 2026-12-12 the collector went live at [analytics.hayzen.ca](https://analytics.hayzen.ca). The public page shows the previous UTC month's rounded university counts and links to the [policy](https://analytics.hayzen.ca/privacy).

## Read the private dashboard

From a checkout with pnpm dependencies installed and SSH access to the Docker host, set HOST to its SSH destination. The script uses the local university list and read-only queries, including with the original collector.

```sh
sh ops/insights/open.sh "$HOST"
```

On 2026-12-26 the reader began fetching aggregate JSON over SSH from the collector and separately from the feedback relay. It renders a script-free page locally in `~/hayzen-insights/index.html` with owner-only permissions. The page includes small groups and user-entered school names. Keep it private. A missing or older relay leaves request totals unavailable. Set `HAYZEN_INSIGHTS_HOST` in your shell profile to skip the argument.

For the collector counters alone, run this on the Docker host.

```sh
docker exec hayzen-insights node --experimental-strip-types dashboard.mjs
```

Activity counts installations. The seven-day count stops at the start of the current UTC month when IDs change. Returning means active on at least two dates this month. A campus is counted once per installation per month after a successful real sync. Several installations can belong to one person.

On 2026-12-26 the private page added month-to-date and previous full month install counts for every built-in university. Zero means no reporting installs were observed. Older builds ignored schools beyond Carleton and uOttawa, so the missing history cannot be reconstructed.

The problems table ranks counts over the last seven UTC dates. Percentages use 30-day attempts, turns or tool calls. A failed request can contribute to a sync, one or more connectors and a request error. A sign-in request takes precedence in the combined sync result. Use the version and connector breakdown to isolate a regression. The network, HTTP and unreadable page categories are best-effort classifications made locally. Older sync counters have no version, excluded thrown attempts and did not include background refreshes.

For each provider, model and requested reasoning effort, the first turn in a desktop process counts a session. Each distinct thread seen in that session counts once. Session and conversation averages are approximate across the 30-day cutoff. Input and output averages per turn use only turns with the corresponding provider counts. A missing token measure is unknown. Providers vary in what they report. Startup measures process uptime when the local server creates the reporter. App health counts failed unary RPC calls. AI failures and tool errors have separate counters. Only structured HTTP 429 failures count toward the rate limit metric.

Batches stay in memory for a two-minute flush interval. Closing the app, network failures and DNS filtering can drop samples. Reporting is unauthenticated. Treat counts as estimates.

## Reading expanded reports

On 2026-12-26 expanded reporting became opt-in. Previous participants must opt in again after upgrading. A change in participation or version mix can look like a change in adoption. The first reports start a new baseline. Older clients cannot supply missing history.

- Setup measures the first 30 UTC dates since opting in, including existing users. Milestones are independent. An install can get an AI answer before signing in. A return requires a day-zero report and activity on exactly day 1, 7 or 30. Each denominator includes return dates in the last 30 completed UTC days. An app left running can count as active.
- Affected installations count once per category per month. Sign-ins without a successful sync can include lost reports. Empty results count successful checks for supported connectors. Empty terms and unreleased grades are possible.
- Needs attention orders findings by the number of installations, events or timing observations behind each flag. Start with the affected installs and check the detailed tables. Timing percentiles show histogram ceilings. Release comparisons use the preceding qualifying version on the same OS and release channel for each operation. Both versions need 10 samples. A 25% rise in mean time or 10 percentage point rise in failure rate triggers a flag. An unclean exit is observed at the next launch and can include power loss or forced shutdown.
- University requests count separately opted-in, successfully emailed submissions over 30 UTC dates. The reader hides exact matches for supported school names and IDs. Spelling variants may split demand. These are submissions, not unique people.

## Deploy

On 2026-12-26 the site build began emitting `universities.json` from the built-in university manifests. The collector bundled a fallback snapshot and refreshed the list from the site container at startup and every 15 minutes. Adding a university requires no telemetry edits or collector rebuild. The normal site publish updates the allowlist and a desktop release enables reporting from that school.

Build from a checkout with pnpm dependencies installed. Upgrade the collector and its privacy page first. Deploy the [site and feedback relay](05_site-deploy.md) using the manual deploy script so the relay receives the new code and its private counts volume. Static publication alone only updates the form and university directory. Release the desktop last. Older clients remain compatible. The collector keeps existing tables and public thresholds.

From the repository root, set HOST to the VPS SSH destination. The shared nginx-proxy and its ACME companion must already serve the webnet Docker network. The location configuration disables request logging on the HTTPS reporting route. The collector connects to PostgreSQL over a private socket. The database has no network interface exposed to other containers.

```sh
ssh "$HOST" 'mkdir -p /var/www/hayzen-insights'
ssh "$HOST" 'docker exec -i nginx-proxy sh -c "cat > /etc/nginx/vhost.d/analytics.hayzen.ca_location"' <<'EOF'
access_log off;
error_log /dev/null crit;
client_max_body_size 4k;
EOF
sh ops/insights/bundle.sh | ssh "$HOST" 'cd /var/www/hayzen-insights && tar xzf -'
ssh "$HOST" 'cd /var/www/hayzen-insights && docker compose build && sh check.sh && docker compose up -d --wait'
curl -fsS https://analytics.hayzen.ca/health
```

The check starts a disposable PostgreSQL container on a separate socket. It tests aggregation, retries, validation and university thresholds without adding artificial activity to the live dashboard. Keep the database volume across upgrades. Run `docker compose stop collector` in the deployment directory to pause ingestion.

## Ingestion limits

On 2026-12-26 the collector capped each process at 64 connections, 16 concurrent handlers and 900 report attempts per minute, with 180 per address. Check that the shared proxy overwrites `X-Real-IP` and that its trusted upstream configuration preserves real client addresses. Shared addresses can hit the limit together. Keep the 4 KiB proxy body limit and disable logging on the reporting route.

The collector checks the database size every minute. It returns HTTP 503 for reports if the check fails or the database reaches 512 MiB. The health route only checks database connectivity. Monitor disk space and database size separately. This is a soft stop. Concurrent writes, PostgreSQL overhead and logs can use more space. Hourly retention deletes old rows, but database files can stay allocated. If writes stop, inspect traffic and disk usage, pause collection if necessary, and plan database maintenance with a backup before resuming.
