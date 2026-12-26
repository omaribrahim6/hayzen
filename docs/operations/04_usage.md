# Usage reports

On 2026-12-12 the collector went live at [analytics.hayzen.ca](https://analytics.hayzen.ca). The public page shows the previous UTC month's rounded university counts and links to the [policy](https://analytics.hayzen.ca/privacy).

## Read the private dashboard

From a checkout with pnpm dependencies installed and SSH access to the Docker host, set HOST to its SSH destination. The script uses the local university list and read-only queries, including with the original collector.

```sh
sh ops/insights/open.sh "$HOST"
```

The collector container renders the page and SSH carries it back. It is saved with owner-only permissions in `~/hayzen-insights`, contains no scripts, and is never served over the network. Set `HAYZEN_INSIGHTS_HOST` in your shell profile to skip the argument.

For every raw counter, run this on the Docker host.

```sh
docker exec hayzen-insights node --experimental-strip-types dashboard.mjs
```

Activity counts installations. The seven-day count stops at the start of the current UTC month when IDs change. Returning means active on at least two dates this month. A campus is counted once per installation per month after a successful real sync. Several installations can belong to one person.

On 2026-12-26 the private page added month-to-date and previous full month install counts for every built-in university. Zero means no reporting installs were observed. Older builds ignored schools beyond Carleton and uOttawa, so the missing history cannot be reconstructed.

The problems table ranks counts over the last seven UTC dates. Percentages use 30-day attempts, turns or tool calls. A failed request can contribute to a sync, one or more connectors and a request error. A sign-in request takes precedence in the combined sync result. Use the version and connector breakdown to isolate a regression. The network, HTTP and unreadable page categories are best-effort classifications made locally. Older sync counters have no version, excluded thrown attempts and did not include background refreshes.

For each provider, model and requested reasoning effort, the first turn in a desktop process counts a session. Each distinct thread seen in that session counts once. Session and conversation averages are approximate across the 30-day cutoff. Input and output averages per turn use only turns with the corresponding provider counts. A missing token measure is unknown. Providers vary in what they report. Startup measures process uptime when the local server creates the reporter. App health counts failed unary RPC calls. AI failures and tool errors have separate counters. Only structured HTTP 429 failures count toward the rate limit metric.

Batches stay in memory for a two-minute flush interval. Closing the app, network failures and DNS filtering can drop samples. Reporting is unauthenticated. Treat counts as estimates.

## Deploy

On 2026-12-26 the site build began emitting `universities.json` from the built-in university manifests. The collector bundled a fallback snapshot and refreshed the list from the site container at startup and every 15 minutes. Adding a university requires no telemetry edits or collector rebuild. The normal site publish updates the allowlist and a desktop release enables reporting from that school.

For the initial upgrade, build the bundle from a checkout with pnpm dependencies installed. Upgrade the collector before releasing the desktop. Older clients remain compatible. The collector keeps the existing tables and public thresholds.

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
