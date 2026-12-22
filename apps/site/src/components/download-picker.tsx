import { useState } from "react";
import { ArrowDown, ArrowRight } from "lucide-react";
import { Link } from "@/lib/router";
import {
  detectPlatform,
  PLATFORM_NAME,
  useReleases,
  type AssetVariant,
  type Platform,
} from "@/lib/release";
import { cn } from "@/lib/utils";
import { OsIcon } from "./sections/download-button";

const PLATFORMS: readonly Platform[] = ["windows", "mac", "linux"];

const VARIANT_OPTIONS: Record<Platform, readonly { id: AssetVariant; label: string }[]> = {
  windows: [{ id: "win-x64", label: "x64" }],
  mac: [
    { id: "mac-arm64", label: "Apple Silicon" },
    { id: "mac-x64", label: "Intel" },
  ],
  linux: [
    { id: "linux-appimage", label: "AppImage" },
    { id: "linux-deb", label: ".deb" },
  ],
};

export function DownloadPicker({ className }: { className?: string }) {
  const { status, latestStable } = useReleases();
  const [device] = useState(detectPlatform);
  const [platform, setPlatform] = useState<Platform>(device ?? "windows");
  const [variants, setVariants] = useState<Record<Platform, AssetVariant>>({
    windows: "win-x64",
    mac: "mac-arm64",
    linux: "linux-appimage",
  });

  const activeVariant = variants[platform];
  const variantList = VARIANT_OPTIONS[platform];
  const asset =
    latestStable?.assets.find((a) => a.variant === activeVariant) ??
    latestStable?.assets.find((a) => a.platform === platform) ??
    null;

  const cycleVariant = () => {
    if (variantList.length < 2) return;
    const idx = variantList.findIndex((v) => v.id === activeVariant);
    const next = variantList[(idx + 1) % variantList.length]!;
    setVariants((prev) => ({ ...prev, [platform]: next.id }));
  };

  const activeVariantLabel =
    variantList.find((v) => v.id === activeVariant)?.label ?? variantList[0]!.label;

  return (
    <div className={cn("w-full max-w-[560px]", className)}>
      <div className="flex flex-col gap-2 rounded-2xl border-[1.5px] border-border-strong bg-[#0e0e0e] p-2 sm:flex-row sm:items-center">
        {asset ? (
          <a
            href={asset.url}
            className="group flex min-h-[48px] flex-1 items-center gap-3 rounded-xl bg-foreground px-3.5 py-2 text-left text-background transition-colors hover:bg-white"
          >
            <span className="flex size-9 flex-none items-center justify-center rounded-lg bg-black/10 transition-transform duration-200 group-hover:translate-y-0.5">
              <ArrowDown className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold leading-tight tracking-[-0.012em]">
                Download for {PLATFORM_NAME[platform]}
              </span>
              <span className="mt-0.5 block font-mono text-[11px] leading-none text-black/65">
                {latestStable?.tag} · {asset.shortLabel} · {asset.sizeMb} MB
              </span>
            </span>
          </a>
        ) : (
          <Link
            to="/downloads"
            className="group flex min-h-[48px] flex-1 items-center gap-3 rounded-xl bg-foreground px-3.5 py-2 text-left text-background transition-colors hover:bg-white"
          >
            <span className="flex size-9 flex-none items-center justify-center rounded-lg bg-black/10">
              <ArrowRight className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold leading-tight tracking-[-0.012em]">
                {status === "loading" ? `Download for ${PLATFORM_NAME[platform]}` : "Get Hayzen"}
              </span>
              <span className="mt-0.5 block font-mono text-[11px] leading-none text-black/65">
                {latestStable?.tag ?? "Windows, macOS & Linux"}
              </span>
            </span>
          </Link>
        )}

        <div className="flex items-center justify-between gap-1.5 rounded-xl border border-border bg-black/70 p-1">
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Operating system">
            {PLATFORMS.map((p) => {
              const selected = p === platform;
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={PLATFORM_NAME[p]}
                  onClick={() => setPlatform(p)}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium transition-colors",
                    selected
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <OsIcon platform={p} className="size-4" />
                  <span className={cn(selected ? "inline" : "hidden")}>{PLATFORM_NAME[p]}</span>
                </button>
              );
            })}
          </div>

          {variantList.length > 1 && (
            <button
              type="button"
              onClick={cycleVariant}
              title={`Switch ${PLATFORM_NAME[platform]} build`}
              className="inline-flex h-9 items-center gap-1.5 border-l border-border pl-2.5 pr-2 font-mono text-[11px] text-foreground/85 transition-colors hover:text-white"
            >
              <span>{activeVariantLabel}</span>
            </button>
          )}
        </div>
      </div>

      {device === null && (
        <p className="mt-3 px-1 text-[13.5px] leading-relaxed text-foreground/85">
          Hayzen installs on a Windows, macOS or Linux computer first. Then pair this device from
          Settings → iPad &amp; Mobile.
        </p>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[13px] text-muted-foreground">
        <Link to="/downloads" className="transition-colors hover:text-foreground">
          All platforms &amp; nightly
        </Link>
        <span aria-hidden className="text-border-strong">
          ·
        </span>
        <Link to="/changelog" className="transition-colors hover:text-foreground">
          {latestStable ? `What's new in ${latestStable.tag}` : "Changelog"}
        </Link>
        <span aria-hidden className="text-border-strong">
          ·
        </span>
        <span>MIT open source</span>
      </div>
    </div>
  );
}
