import { ArrowRight, ArrowUpRight, Bug, GitPullRequest, Sparkles } from "lucide-react";
import { CopyBlock } from "@/components/copy-block";
import { DownloadPicker } from "@/components/download-picker";
import { Link } from "@/lib/router";
import { CONTRIBUTING_URL, FROM_SOURCE_CMD } from "@/lib/site";

export function Download() {
  return (
    <section id="download" className="section-pad border-t-[1.5px] border-border">
      <div className="wrap">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <p className="eyebrow">Download</p>
            <h2 className="poster mt-3 text-[clamp(3rem,1.6rem+5.5vw,6.4rem)]">Get Hayzen.</h2>
            <p className="mt-5 max-w-[46ch] text-[17px] leading-relaxed text-muted-foreground">
              Free for every student, forever. Native installers for Windows, macOS, and Linux with
              built-in auto-updates and a nightly channel.
            </p>
            <div className="mt-8">
              <DownloadPicker />
            </div>
          </div>

          <div className="space-y-4 lg:col-span-5">
            <CopyBlock label="Or build from source" text={FROM_SOURCE_CMD} />
            <div className="grid grid-cols-3 gap-2.5 text-[13px]">
              <Link
                to="/feedback?kind=bug"
                className="card flex items-center justify-between gap-2 px-3.5 py-3 text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Bug className="size-3.5" aria-hidden /> Bug
                </span>
                <ArrowRight className="size-3.5 opacity-60" aria-hidden />
              </Link>
              <Link
                to="/feedback?kind=idea"
                className="card flex items-center justify-between gap-2 px-3.5 py-3 text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="size-3.5" aria-hidden /> Idea
                </span>
                <ArrowRight className="size-3.5 opacity-60" aria-hidden />
              </Link>
              <a
                href={CONTRIBUTING_URL}
                target="_blank"
                rel="noreferrer"
                className="card flex items-center justify-between gap-2 px-3.5 py-3 text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
              >
                <span className="inline-flex items-center gap-1.5">
                  <GitPullRequest className="size-3.5" aria-hidden /> PRs
                </span>
                <ArrowUpRight className="size-3.5 opacity-60" aria-hidden />
              </a>
            </div>
            <p className="px-1 text-[13px] text-muted-foreground">
              Looking for all installers, nightly builds, or iPad setup?{" "}
              <Link to="/downloads" className="text-foreground underline underline-offset-4">
                Open the full downloads page
              </Link>
              .
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
