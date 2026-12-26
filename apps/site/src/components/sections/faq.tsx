import type { ReactNode } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { Link } from "@/lib/router";
import { ISSUES_URL, SECURITY_URL } from "@/lib/site";

const QA: readonly { q: string; a: ReactNode }[] = [
  {
    q: "Is it really free?",
    a: "Yes. Hayzen is 100% free and MIT open source. There is no Hayzen account, no cloud database for your data, and no subscription. Bring your existing AI CLI subscription, ChatGPT plan, API key, or run Ollama locally for free.",
  },
  {
    q: "Does Hayzen see my university password?",
    a: (
      <>
        No. You sign in on your university's official login page (including Duo and MFA) inside an
        isolated window whose title bar shows the exact host you are on. Hayzen never sees or stores
        your password.{" "}
        <a
          href={SECURITY_URL}
          target="_blank"
          rel="noreferrer"
          className="text-foreground underline underline-offset-4"
        >
          Read SECURITY.md
        </a>
        .
      </>
    ),
  },
  {
    q: "Where does my academic data live?",
    a: "Everything stays on your computer in a local SQLite database (hayzen.db). Demo mode uses a separate demo.db so it never touches real grades. Your courses, grades, and files leave your laptop only when you send a question to a cloud AI provider. The updated app asks you to opt in before sharing usage statistics, including university sync outcomes, feature use, return visits, AI usage and crash counts. Reports exclude messages, files, grades and crash dumps. You can review queued reports or turn sharing off in Settings → Privacy.",
  },
  {
    q: "Can the AI change my grades or submit assignments?",
    a: "No. The AI can read your synced semester and propose edits to your local workspace, like updating a moved deadline. Every proposal lands in your Inbox and only applies if you approve it, with full transactional undo.",
  },
  {
    q: "How does the iPad and phone companion work without an App Store app?",
    a: "Pair over local Wi-Fi or Tailscale by scanning a 5-minute single-use QR code in Safari and adding Hayzen to your Home Screen. Paired devices only get scoped study access (Today, courses, PDFs, notebooks, flashcards, and Ask), never AI keys or university cookies.",
  },
  {
    q: "My university isn't supported yet. What now?",
    a: (
      <>
        Head to the{" "}
        <Link to="/universities" className="text-foreground underline underline-offset-4">
          Universities page
        </Link>{" "}
        to request your school or open a manifest PR. Schools running Brightspace, Canvas or Banner
        reuse the built-in adapters.
      </>
    ),
  },
];

export function Faq() {
  return (
    <section id="faq" className="paper-band section-pad border-t-[1.5px] border-border">
      <div className="wrap">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <p className="eyebrow">FAQ</p>
            <h2 className="poster mt-3 text-[clamp(2.1rem,1.4rem+2.6vw,3.4rem)]">
              Questions students ask.
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">
              Still wondering about something? Send a message directly or search GitHub.
            </p>
            <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[14.5px] font-medium">
              <Link to="/feedback" className="text-foreground underline underline-offset-4">
                Send feedback
              </Link>
              <a
                href={ISSUES_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                GitHub issues
                <ArrowUpRight className="size-4" aria-hidden />
              </a>
            </div>
          </div>

          <div className="divide-y-[1.5px] divide-border border-y-[1.5px] border-border lg:col-span-8">
            {QA.map(({ q, a }) => (
              <details key={q} className="group py-1">
                <summary className="flex cursor-pointer list-none items-center gap-4 py-5 text-[17.5px] font-semibold tracking-[-0.015em] [&::-webkit-details-marker]:hidden">
                  <span className="flex-1">{q}</span>
                  <Plus
                    className="size-4 flex-none text-muted-foreground transition-transform duration-200 group-open:rotate-45 group-open:text-foreground"
                    aria-hidden
                  />
                </summary>
                <div className="pb-5 pr-8 text-[15.5px] leading-relaxed text-muted-foreground">
                  {a}
                </div>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
