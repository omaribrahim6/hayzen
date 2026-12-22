import { useState } from "react";
import { ArrowUpRight, Download as DownloadIcon, Smartphone, Terminal } from "lucide-react";
import { CopyBlock } from "@/components/copy-block";
import { OsIcon } from "@/components/sections/download-button";
import {
  detectPlatform,
  formatReleaseDate,
  useReleases,
  type Platform,
  type ReleaseEntry,
} from "@/lib/release";
import { Link } from "@/lib/router";
import { FROM_SOURCE_CMD, RELEASES_URL, USER_GUIDE_URL } from "@/lib/site";
import { cn } from "@/lib/utils";

type Channel = "stable" | "nightly";

const PLATFORM_META: Record<
  Platform,
  { title: string; subtitle: string; note: string; tip?: string }
> = {
  windows: {
    title: "Windows",
    subtitle: "Windows 10 & 11 (x64) · Self-updating installer",
    note: "Installs for your user account only (no admin prompt) and adds Hayzen to the Start menu.",
    tip: "If Windows SmartScreen warns about an unrecognized app on first launch, choose More info → Run anyway.",
  },
  mac: {
    title: "macOS",
    subtitle: "Apple Silicon & Intel · Drag-to-Applications .dmg",
    note: "Separate native builds for Apple Silicon (arm64) and Intel (x64) with built-in auto-updates.",
    tip: "If macOS says it cannot verify the developer on first open, go to System Settings → Privacy & Security and choose Open Anyway.",
  },
  linux: {
    title: "Linux",
    subtitle: "x86-64 · .deb package & portable AppImage",
    note: "Install the .deb with apt or run the standalone AppImage directly. Both check for updates inside the app.",
  },
};

const PLATFORM_ORDER: readonly Platform[] = ["windows", "mac", "linux"];

function PlatformCard({
  platform,
  release,
  isCurrentDevice,
}: {
  platform: Platform;
  release: ReleaseEntry | null;
  isCurrentDevice: boolean;
}) {
  const meta = PLATFORM_META[platform];
  const assets = release?.assets.filter((a) => a.platform === platform) ?? [];

  return (
    <div
      className={cn(
        "card flex flex-col justify-between p-7",
        isCurrentDevice && "border-foreground/60",
      )}
    >
      <div>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <OsIcon platform={platform} className="size-5" />
            <h2 className="font-display text-[26px] font-bold tracking-[-0.025em]">{meta.title}</h2>
          </div>
          {isCurrentDevice && (
            <span className="rounded-md bg-foreground px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-black">
              Your device
            </span>
          )}
        </div>

        <p className="mt-2 font-mono text-[12px] text-muted-foreground">{meta.subtitle}</p>
        <p className="mt-4 text-[14.5px] leading-relaxed text-muted-foreground">{meta.note}</p>

        <div className="mt-6 space-y-2.5">
          {assets.length > 0 ? (
            assets.map((a) => (
              <a
                key={a.url}
                href={a.url}
                className="flex items-center gap-3 rounded-xl border-[1.5px] border-border bg-black px-4 py-3 text-[14px] font-medium transition-colors hover:border-foreground/50 hover:bg-surface-2"
              >
                <DownloadIcon className="size-4 flex-none" aria-hidden />
                <span className="truncate">{a.label}</span>
                <span className="ml-auto font-mono text-[11.5px] text-muted-foreground tabular">
                  {a.sizeMb} MB
                </span>
              </a>
            ))
          ) : (
            <a
              href={release?.url ?? RELEASES_URL}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between rounded-xl border-[1.5px] border-border bg-black px-4 py-3 text-[14px] font-medium transition-colors hover:border-border-strong"
            >
              <span>Download from GitHub Releases</span>
              <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden />
            </a>
          )}
        </div>
      </div>

      {meta.tip && (
        <p className="mt-6 border-t border-border pt-4 text-[13px] leading-relaxed text-muted-foreground">
          {meta.tip}
        </p>
      )}
    </div>
  );
}

export function DownloadsPage() {
  const { status, latestStable, latestNightly } = useReleases();
  const [channel, setChannel] = useState<Channel>("stable");
  const currentOs = detectPlatform();

  const activeRelease = channel === "nightly" && latestNightly ? latestNightly : latestStable;
  const appImage =
    activeRelease?.assets.find((a) => a.variant === "linux-appimage")?.filename ??
    "Hayzen-x86_64.AppImage";

  return (
    <div className="pb-20">
      <section className="pt-14 sm:pt-20">
        <div className="wrap">
          <div className="grid gap-8 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-8">
              <p className="eyebrow">Downloads</p>
              <h1 className="poster mt-3 text-[clamp(2.9rem,1.4rem+5.2vw,5.6rem)]">
                Download Hayzen.
              </h1>
              <p className="mt-5 max-w-[54ch] text-[17px] leading-relaxed text-muted-foreground">
                Choose your device below. Hayzen is 100% free and MIT open source on every platform,
                with built-in updates you can switch between Stable and Nightly in Settings.
              </p>
            </div>

            <div className="flex flex-col items-start gap-3 lg:col-span-4 lg:items-end">
              <div
                className="inline-flex rounded-xl border-[1.5px] border-border bg-surface p-1"
                role="tablist"
                aria-label="Release channel"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={channel === "stable"}
                  onClick={() => setChannel("stable")}
                  className={cn(
                    "rounded-lg px-4 py-2 text-[13.5px] font-semibold transition-colors",
                    channel === "stable"
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Stable
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={channel === "nightly"}
                  disabled={!latestNightly && status === "ready"}
                  onClick={() => setChannel("nightly")}
                  className={cn(
                    "rounded-lg px-4 py-2 text-[13.5px] font-semibold transition-colors disabled:opacity-40",
                    channel === "nightly"
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Nightly
                </button>
              </div>

              {activeRelease && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12px] text-muted-foreground">
                  <span className="text-foreground">{activeRelease.tag}</span>
                  <span>·</span>
                  <span>{formatReleaseDate(activeRelease.publishedAt)}</span>
                  <span>·</span>
                  <Link to="/changelog" className="text-foreground underline underline-offset-4">
                    Release notes
                  </Link>
                </div>
              )}
            </div>
          </div>

          <div className="mt-12 grid gap-5 lg:grid-cols-3">
            {PLATFORM_ORDER.map((p) => (
              <PlatformCard
                key={p}
                platform={p}
                release={activeRelease}
                isCurrentDevice={p === currentOs}
              />
            ))}
          </div>

          <div className="mt-6 grid gap-5 lg:grid-cols-12">
            <div className="card p-7 lg:col-span-6">
              <div className="flex items-center gap-2.5">
                <Smartphone className="size-5" aria-hidden />
                <h2 className="font-display text-[24px] font-bold tracking-[-0.025em]">
                  iPad &amp; Phone Companion
                </h2>
              </div>
              <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
                No App Store download or developer account required. Install Hayzen on your desktop
                first, open{" "}
                <strong className="text-foreground">Settings → iPad &amp; Mobile</strong>, scan the
                5-minute QR code with your camera, and tap{" "}
                <strong className="text-foreground">Share → Add to Home Screen</strong>.
              </p>
              <ul className="mt-5 space-y-2 border-t border-border pt-4 text-[14px] text-muted-foreground">
                <li>· Apple Pencil ink on lecture PDFs and ruled/grid/dotted notebooks</li>
                <li>· Pin PDFs and review FSRS flashcards offline with your computer off</li>
                <li>· Optional 1-click Tailscale HTTPS pairing for off-campus access</li>
              </ul>
            </div>

            <div className="card p-7 lg:col-span-6">
              <div className="flex items-center gap-2.5">
                <Terminal className="size-5" aria-hidden />
                <h2 className="font-display text-[24px] font-bold tracking-[-0.025em]">
                  Linux install commands
                </h2>
              </div>
              <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
                Quick terminal commands after downloading either the Debian package or portable
                AppImage.
              </p>
              <div className="mt-5 space-y-3">
                <CopyBlock
                  label="Debian / Ubuntu (.deb)"
                  text="sudo apt install ./Hayzen-*-linux-amd64.deb"
                />
                <CopyBlock label="Portable AppImage" text={`chmod +x ${appImage}\n./${appImage}`} />
              </div>
            </div>
          </div>

          <div className="mt-14 border-t-[1.5px] border-border pt-12">
            <div className="grid gap-8 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-5">
                <p className="eyebrow">Build from source</p>
                <h2 className="poster mt-3 text-[clamp(1.9rem,1.3rem+2vw,2.9rem)]">
                  Inspect and run it straight from Git.
                </h2>
                <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">
                  Requires Node.js 24+ and pnpm. Every release binary is built from the exact same
                  public repository.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <a href={RELEASES_URL} target="_blank" rel="noreferrer" className="btn-ghost">
                    All GitHub releases
                    <ArrowUpRight className="size-4" aria-hidden />
                  </a>
                  <a href={USER_GUIDE_URL} target="_blank" rel="noreferrer" className="btn-ghost">
                    Setup guide
                    <ArrowUpRight className="size-4" aria-hidden />
                  </a>
                </div>
              </div>
              <div className="lg:col-span-7">
                <CopyBlock label="Build locally" text={FROM_SOURCE_CMD} />
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
