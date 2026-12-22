import { ArrowUpRight, Download as DownloadIcon } from "lucide-react";
import ask from "@/assets/shots/ask.webp";
import ipad from "@/assets/shots/ipad.webp";
import phone from "@/assets/shots/phone.webp";
import plan from "@/assets/shots/plan.webp";
import study from "@/assets/shots/study.webp";
import { CopyBlock } from "@/components/copy-block";
import { HayzenMark, Logo } from "@/components/mark";
import { LICENSE_URL, REPO_URL } from "@/lib/site";

const ONE_LINER =
  "Hayzen is a free, open-source, local-first AI desktop workspace for university students.";

const PARAGRAPH =
  "Hayzen is an open-source desktop workspace for university students. One official university sign-in syncs courses, assignments, live grades, weekly timetable, exam rooms, transcript, and degree audit into a local SQLite database on the student's own computer. Students can study across desktop, iPad, and phone, connect any AI model they already use (Claude Code, Codex, ChatGPT, Ollama, or API keys), and rely on deterministic code for grade and CGPA math with server-verified source citations.";

const FACTS = [
  ["Project", "Hayzen"],
  ["Website", "https://hayzen.ca"],
  ["Repository", REPO_URL],
  ["License", "MIT (100% free & open source)"],
  [
    "Platforms",
    "Windows (x64), macOS (Apple Silicon & Intel), Linux (.deb & AppImage), iPad & Phone web companion",
  ],
  [
    "Storage",
    "Local SQLite (node:sqlite worker thread, 4 MiB cache cap); no cloud storage for academic data",
  ],
  [
    "Idle sync RAM",
    "0 MB (short-lived hidden Electron BrowserWindow destroyed immediately on endSync())",
  ],
  ["Typeface", "Allo (SIL OFL) for display & UI, Geist Mono for code and tabular figures"],
] as const;

const SWATCHES = [
  { name: "Canvas", hex: "#000000" },
  { name: "Surface", hex: "#0B0B0B" },
  { name: "Rule", hex: "#222222" },
  { name: "Muted", hex: "#9A9A9A" },
  { name: "Ink", hex: "#F2F2F2" },
] as const;

const SHOTS = [
  {
    src: plan,
    title: "Plan workspace",
    caption: "Today timeline, next class, and Inbox approvals.",
  },
  {
    src: study,
    title: "Study workspace",
    caption: "Course materials, notes, and FSRS flashcards.",
  },
  {
    src: ask,
    title: "Ask workspace",
    caption: "Deterministic grade simulations with verified citations.",
  },
  {
    src: ipad,
    title: "iPad companion",
    caption: "Side-by-side lecture PDFs and Apple Pencil notebooks.",
  },
  {
    src: phone,
    title: "Phone companion",
    caption: "Offline-ready Today agenda and flashcard reviews.",
  },
] as const;

export function PressPage() {
  return (
    <div className="pb-20">
      <section className="pt-14 sm:pt-20">
        <div className="wrap">
          <div className="grid gap-8 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-8">
              <p className="eyebrow">Press kit &amp; facts</p>
              <h1 className="poster mt-3 text-[clamp(2.9rem,1.4rem+5.2vw,5.6rem)]">
                Writing about Hayzen.
              </h1>
              <p className="mt-5 max-w-[56ch] text-[17px] leading-relaxed text-muted-foreground">
                Verified descriptions, project facts, logos, monochrome palette swatches, and
                product screenshots for articles, campus clubs, and directories.
              </p>
            </div>
            <div className="lg:col-span-4 lg:flex lg:justify-end">
              <a href={LICENSE_URL} target="_blank" rel="noreferrer" className="btn-ghost">
                MIT License
                <ArrowUpRight className="size-4" aria-hidden />
              </a>
            </div>
          </div>

          <div className="mt-14 grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-6">
              <CopyBlock label="One-line description" prompt="" text={ONE_LINER} />
              <CopyBlock label="Short paragraph" prompt="" text={PARAGRAPH} />
            </div>

            <div className="card p-6 sm:p-7 lg:col-span-6">
              <h2 className="eyebrow">Facts</h2>
              <dl className="mt-4 divide-y divide-border text-[14.5px]">
                {FACTS.map(([k, v]) => (
                  <div key={k} className="grid gap-1 py-3 sm:grid-cols-[140px_1fr] sm:gap-4">
                    <dt className="font-mono text-[12px] text-muted-foreground">{k}</dt>
                    <dd className="break-words text-foreground/90">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>

          <div className="mt-16 border-t-[1.5px] border-border pt-14">
            <p className="eyebrow">Brand &amp; Palette</p>
            <div className="mt-6 grid gap-5 lg:grid-cols-12">
              <div className="card flex flex-col justify-between p-7 lg:col-span-5">
                <div className="flex items-center justify-between">
                  <span className="eyebrow">Mark &amp; Wordmark</span>
                  <a
                    href="/favicon.svg"
                    download="hayzen-mark.svg"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-[12.5px] text-foreground/85 hover:border-border-strong"
                  >
                    <DownloadIcon className="size-3.5" aria-hidden /> SVG
                  </a>
                </div>
                <div className="my-10 flex items-center justify-around gap-6">
                  <HayzenMark className="h-16 w-auto text-foreground" />
                  <Logo className="scale-125" />
                </div>
                <p className="text-[13.5px] text-muted-foreground">
                  Set in <strong className="text-foreground">Allo</strong> (bold, -0.028em tracking)
                  beside the folder-H glyph.
                </p>
              </div>

              <div className="card p-7 lg:col-span-7">
                <span className="eyebrow">Folder dark monochrome palette</span>
                <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {SWATCHES.map((s) => (
                    <div key={s.name} className="rounded-xl border border-border bg-black p-2.5">
                      <div
                        className="h-16 rounded-lg border border-white/15"
                        style={{ backgroundColor: s.hex }}
                      />
                      <div className="mt-2.5 text-[13px] font-medium">{s.name}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">{s.hex}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-16 border-t-[1.5px] border-border pt-14">
            <p className="eyebrow">Screenshots</p>
            <div className="mt-6 grid gap-6 md:grid-cols-2">
              {SHOTS.map((s) => (
                <figure key={s.title} className="card overflow-hidden p-4">
                  <img
                    src={s.src}
                    alt={s.caption}
                    className="max-h-[360px] w-full rounded-xl border border-border object-cover object-top"
                  />
                  <figcaption className="mt-3 flex items-baseline justify-between gap-3 px-1">
                    <span className="font-display text-[17px] font-bold">{s.title}</span>
                    <span className="text-[13px] text-muted-foreground">{s.caption}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
