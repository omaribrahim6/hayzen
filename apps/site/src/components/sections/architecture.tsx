import celebrate from "@/assets/mascot/celebrate.webp";
import notes from "@/assets/mascot/notes.webp";
import welcome from "@/assets/mascot/welcome.webp";

const METRICS = [
  {
    value: "< 200 ms",
    label: "SQLite worker boot",
    detail:
      "node:sqlite runs in a dedicated worker thread with a 4 MiB cache cap so disk I/O never stalls the UI.",
  },
  {
    value: "< 1 s",
    label: "Cold start target",
    detail:
      "AI provider SDKs stay in a lazy chunk parsed only on first chat. Zero Zod in the browser bundle.",
  },
  {
    value: "0 MB",
    label: "Idle sync browser RAM",
    detail:
      "No Playwright or extra Chromium. Sync uses one short-lived hidden window destroyed immediately on completion.",
  },
  {
    value: "100%",
    label: "Local & MIT open source",
    detail:
      "Your courses, grades, and chats live in hayzen.db on your own computer. Demo mode uses an isolated demo.db.",
  },
] as const;

const STEPS = [
  {
    n: "01",
    title: "Sign in on your school's page",
    body: "Hayzen opens your university's real login page with full Duo/MFA support and never sees or stores your password.",
    art: welcome,
  },
  {
    n: "02",
    title: "Sync once into local SQLite",
    body: "Courses, files, live grades, weekly classes, exams, transcript, and degree audit fold together automatically.",
    art: notes,
  },
  {
    n: "03",
    title: "Plan, study, and approve edits",
    body: "Ask anything with verified citations. Suggested changes wait in your Inbox for one-click approve, dismiss, or undo.",
    art: celebrate,
  },
] as const;

export function Architecture() {
  return (
    <section id="architecture" className="section-pad border-t-[1.5px] border-border">
      <div className="wrap">
        <div className="grid gap-8 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <p className="eyebrow">Engineered to stay out of your way</p>
            <h2 className="poster mt-3 text-[clamp(2.25rem,1.4rem+3.2vw,4.2rem)]">
              Fast on a student laptop, honest by architecture.
            </h2>
          </div>
          <p className="text-[16px] leading-relaxed text-muted-foreground lg:col-span-5">
            No cloud backend for your data, no background scraping daemon, and no hidden
            subscription. Every budget is benchmarked in the repository.
          </p>
        </div>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {METRICS.map((m) => (
            <div key={m.label} className="card flex flex-col justify-between p-6">
              <div>
                <div className="poster text-[clamp(2.2rem,1.6rem+1.8vw,3.1rem)] tabular">
                  {m.value}
                </div>
                <div className="mt-2 font-mono text-[11px] uppercase tracking-[0.14em] text-foreground/80">
                  {m.label}
                </div>
              </div>
              <p className="mt-5 border-t border-border pt-4 text-[14px] leading-relaxed text-muted-foreground">
                {m.detail}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-16 border-t-[1.5px] border-border pt-14">
          <p className="eyebrow">How it works</p>
          <ol className="mt-8 grid gap-5 md:grid-cols-3">
            {STEPS.map((s) => (
              <li key={s.n} className="card flex flex-col p-6">
                <img src={s.art} alt="" width={256} height={256} className="mascot -ml-2 w-20" />
                <div className="mt-4 flex items-baseline gap-3">
                  <span className="font-mono text-[12px] text-muted-foreground">{s.n}</span>
                  <h3 className="font-display text-[21px] font-bold tracking-[-0.02em]">
                    {s.title}
                  </h3>
                </div>
                <p className="mt-2 text-[14.5px] leading-relaxed text-muted-foreground">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
