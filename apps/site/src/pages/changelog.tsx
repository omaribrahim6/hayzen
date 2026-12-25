import { ArrowUpRight, Download as DownloadIcon } from "lucide-react";
import {
  formatReleaseDate,
  useReleases,
  type ChangeCategory,
  type ReleaseEntry,
} from "@/lib/release";
import { Link } from "@/lib/router";
import { RELEASES_URL } from "@/lib/site";

const CATEGORY_ORDER: readonly { key: ChangeCategory; label: string }[] = [
  { key: "new", label: "New" },
  { key: "faster", label: "Faster" },
  { key: "fixed", label: "Fixed" },
  { key: "other", label: "Other" },
];

function ReleaseRow({ release, isLatest }: { release: ReleaseEntry; isLatest: boolean }) {
  const grouped = CATEGORY_ORDER.map((cat) => ({
    ...cat,
    items: release.changes.filter((c) => c.category === cat.key),
  })).filter((g) => g.items.length > 0);

  return (
    <article className="grid gap-6 border-t-[1.5px] border-border py-12 lg:grid-cols-12">
      <div className="lg:col-span-4">
        <div className="lg:sticky lg:top-24">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[13px] font-semibold text-foreground">
              {release.tag}
            </span>
            {isLatest && (
              <span className="rounded-md bg-foreground px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-black">
                Latest
              </span>
            )}
          </div>

          <time
            dateTime={release.publishedAt}
            className="mt-2 block text-[14px] text-muted-foreground"
          >
            {formatReleaseDate(release.publishedAt)}
          </time>

          <div className="mt-5 flex flex-wrap gap-2">
            <a
              href={release.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-[13px] text-foreground/85 transition-colors hover:border-border-strong hover:text-foreground"
            >
              GitHub release
              <ArrowUpRight className="size-3.5" aria-hidden />
            </a>
            {release.assets.length > 0 && (
              <Link
                to="/downloads"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-[13px] text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
              >
                <DownloadIcon className="size-3.5" aria-hidden />
                {release.assets.length} installers
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="lg:col-span-8">
        <h2 className="poster text-[clamp(1.6rem,1.25rem+1.3vw,2.35rem)]">{release.name}</h2>

        {grouped.length > 0 ? (
          <div className="mt-7 space-y-6">
            {grouped.map((group) => (
              <div key={group.key}>
                <h3 className="eyebrow">{group.label}</h3>
                <ul className="mt-3 space-y-2.5">
                  {group.items.map((item, idx) => (
                    <li
                      key={`${group.key}-${idx}`}
                      className="flex items-start gap-3 text-[15.5px] leading-relaxed text-foreground/90"
                    >
                      <span className="mt-2.5 size-1.5 flex-none rounded-full bg-foreground/70" />
                      <span className="min-w-0 flex-1">
                        {item.scope && (
                          <span className="mr-2 inline-block rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                            {item.scope}
                          </span>
                        )}
                        {item.text}
                        {item.prNumber && item.prUrl && (
                          <a
                            href={item.prUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="ml-2 font-mono text-[12px] text-muted-foreground underline decoration-border-strong underline-offset-4 hover:text-foreground"
                          >
                            #{item.prNumber}
                          </a>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-5 text-[15px] leading-relaxed text-muted-foreground">
            See the full commit diff and release assets on{" "}
            <a
              href={release.url}
              target="_blank"
              rel="noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              GitHub
            </a>
            .
          </p>
        )}
      </div>
    </article>
  );
}

export function ChangelogPage() {
  const { status, releases, latestStable } = useReleases();

  return (
    <div className="pb-20">
      <section className="pt-14 sm:pt-20">
        <div className="wrap">
          <div className="grid gap-8 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-8">
              <p className="eyebrow">Release notes</p>
              <h1 className="poster mt-3 text-[clamp(2.9rem,1.4rem+5.2vw,5.6rem)]">
                What's new in Hayzen.
              </h1>
              <p className="mt-5 max-w-[56ch] text-[17px] leading-relaxed text-muted-foreground">
                Every release, newest first. Pulled live from GitHub Releases so this page never
                drifts from what ships.
              </p>
            </div>

            <div className="flex flex-col items-start gap-3 lg:col-span-4 lg:items-end">
              <a
                href={RELEASES_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-[13.5px] text-muted-foreground hover:text-foreground"
              >
                View full archive on GitHub
                <ArrowUpRight className="size-3.5" aria-hidden />
              </a>
            </div>
          </div>

          <div className="mt-14">
            {status === "loading" ? (
              <div className="space-y-6 border-t-[1.5px] border-border py-12">
                <div className="h-7 w-48 animate-pulse rounded-lg bg-surface-2" />
                <div className="h-4 w-full max-w-xl animate-pulse rounded bg-surface" />
                <div className="h-4 w-full max-w-lg animate-pulse rounded bg-surface" />
              </div>
            ) : releases.length === 0 ? (
              <div className="border-t-[1.5px] border-border py-14 text-muted-foreground">
                No releases here yet. Check{" "}
                <a
                  href={RELEASES_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="text-foreground underline underline-offset-4"
                >
                  GitHub Releases
                </a>
                .
              </div>
            ) : (
              releases.map((r) => (
                <ReleaseRow
                  key={r.id || r.tag}
                  release={r}
                  isLatest={latestStable?.tag === r.tag}
                />
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
