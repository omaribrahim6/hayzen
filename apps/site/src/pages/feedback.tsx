import { useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, CheckCircle2, Loader2, Send } from "lucide-react";
import { Select, type SelectOption } from "@/components/select";
import { submitFeedback, type FeedbackKind } from "@/lib/feedback";
import { Link } from "@/lib/router";
import { ISSUES_URL } from "@/lib/site";
import { cn } from "@/lib/utils";

const CATEGORIES: readonly {
  id: Exclude<FeedbackKind, "university">;
  label: string;
}[] = [
  { id: "bug", label: "Report a bug" },
  { id: "idea", label: "Feature idea" },
  { id: "general", label: "Question / other" },
];

const PLATFORM_OPTIONS: readonly SelectOption[] = [
  { value: "Windows", label: "Windows" },
  { value: "macOS (Apple Silicon)", label: "macOS · Apple Silicon" },
  { value: "macOS (Intel)", label: "macOS · Intel" },
  { value: "Linux", label: "Linux" },
  { value: "iPad / Phone companion", label: "iPad / Phone companion" },
  { value: "Website / not applicable", label: "Website / not applicable" },
];

function initialKind(): Exclude<FeedbackKind, "university"> {
  const k = new URLSearchParams(window.location.search).get("kind");
  if (k === "idea" || k === "general" || k === "bug") return k;
  return "bug";
}

export function FeedbackPage() {
  const [kind, setKind] = useState<Exclude<FeedbackKind, "university">>(initialKind);
  const [platform, setPlatform] = useState("Windows");
  const [subject, setSubject] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedAtRef = useRef(Date.now());

  const githubUrl = `${ISSUES_URL}/new?${new URLSearchParams({
    labels: kind === "bug" ? "bug" : kind === "idea" ? "enhancement" : "",
    title: subject.trim(),
    body: message.trim(),
  }).toString()}`;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    const res = await submitFeedback({
      kind,
      subject: subject.trim() || undefined,
      platform: kind === "bug" ? platform : undefined,
      email: email.trim() || undefined,
      message: message.trim(),
      website: honeypot,
      startedAt: startedAtRef.current,
    });

    setSubmitting(false);
    if (res.ok) {
      setSent(true);
      setSubject("");
      setMessage("");
      setEmail("");
      startedAtRef.current = Date.now();
    } else {
      setError(res.error);
    }
  };

  return (
    <div className="pb-20">
      <section className="pt-14 sm:pt-20">
        <div className="wrap">
          <div className="grid gap-12 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5">
              <p className="eyebrow">Feedback &amp; Support</p>
              <h1 className="poster mt-3 text-[clamp(2.8rem,1.4rem+4.8vw,5rem)]">
                Tell us what's broken or missing.
              </h1>
              <p className="mt-5 text-[16.5px] leading-relaxed text-muted-foreground">
                No GitHub account required. Your note goes straight to the maintainer's inbox. If
                you want a reply, drop your email (optional).
              </p>

              <div className="mt-8 space-y-3 border-t border-border pt-6 text-[14.5px] text-muted-foreground">
                <p>
                  Want to request your school?{" "}
                  <Link to="/universities" className="text-foreground underline underline-offset-4">
                    Use the Universities form
                  </Link>
                  .
                </p>
                <p>
                  Have a GitHub account?{" "}
                  <a
                    href={ISSUES_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-foreground underline underline-offset-4"
                  >
                    Browse open issues
                    <ArrowUpRight className="size-3.5" aria-hidden />
                  </a>
                </p>
              </div>
            </div>

            <div className="lg:col-span-7">
              {sent ? (
                <div className="card p-8">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="size-6 flex-none text-foreground" aria-hidden />
                    <h2 className="font-display text-[24px] font-bold tracking-[-0.02em]">
                      Message sent
                    </h2>
                  </div>
                  <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
                    Thanks for writing in. Your feedback has been delivered straight to the
                    maintainer.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSent(false)}
                    className="btn-ghost mt-6 h-10 px-4 text-[14px]"
                  >
                    Send another message
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="card space-y-5 p-7">
                  <div className="sr-only" aria-hidden="true">
                    <label htmlFor="fb-website">Website</label>
                    <input
                      id="fb-website"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={honeypot}
                      onChange={(e) => setHoneypot(e.target.value)}
                    />
                  </div>

                  <div>
                    <span className="eyebrow block">Topic</span>
                    <div
                      className="mt-2.5 grid gap-2 sm:grid-cols-3"
                      role="radiogroup"
                      aria-label="Feedback topic"
                    >
                      {CATEGORIES.map((c) => {
                        const selected = c.id === kind;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => setKind(c.id)}
                            className={cn(
                              "rounded-xl border-[1.5px] px-3.5 py-2.5 text-left transition-colors",
                              selected
                                ? "border-foreground bg-foreground text-background"
                                : "border-border bg-black text-foreground/85 hover:border-border-strong",
                            )}
                          >
                            <span className="block text-[14px] font-semibold">{c.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className={cn(kind !== "bug" && "sm:col-span-2")}>
                      <label htmlFor="fb-subject" className="eyebrow block">
                        Short summary
                      </label>
                      <input
                        id="fb-subject"
                        type="text"
                        maxLength={120}
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        placeholder={
                          kind === "bug"
                            ? "e.g. Brightspace sync stalled on macOS"
                            : kind === "idea"
                              ? "e.g. Export exam calendar per course"
                              : "What's this about?"
                        }
                        className="mt-2 h-11 w-full rounded-xl border-[1.5px] border-border bg-black px-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/60 focus:border-foreground focus:outline-none"
                      />
                    </div>

                    {kind === "bug" && (
                      <div>
                        <label
                          id="fb-platform-label"
                          htmlFor="fb-platform"
                          className="eyebrow block"
                        >
                          Device / OS
                        </label>
                        <Select
                          id="fb-platform"
                          labelId="fb-platform-label"
                          value={platform}
                          options={PLATFORM_OPTIONS}
                          onChange={setPlatform}
                          className="mt-2"
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <label htmlFor="fb-message" className="eyebrow block">
                      Details
                    </label>
                    <textarea
                      id="fb-message"
                      required
                      minLength={5}
                      maxLength={3000}
                      rows={5}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder={
                        kind === "bug"
                          ? "What happened, what you expected, and any error text you saw..."
                          : "Tell us what you'd like to see or ask..."
                      }
                      className="mt-2 w-full rounded-xl border-[1.5px] border-border bg-black p-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/60 focus:border-foreground focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="fb-email" className="eyebrow block">
                      Your email (optional)
                    </label>
                    <input
                      id="fb-email"
                      type="email"
                      maxLength={120}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Only if you want a reply"
                      className="mt-2 h-11 w-full rounded-xl border-[1.5px] border-border bg-black px-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/60 focus:border-foreground focus:outline-none"
                    />
                  </div>

                  {error && (
                    <p
                      role="alert"
                      className="rounded-xl border border-border-strong bg-black px-4 py-3 text-[14px] text-foreground"
                    >
                      {error}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                    <button type="submit" disabled={submitting} className="btn-primary">
                      {submitting ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Send className="size-4" aria-hidden />
                      )}
                      {submitting ? "Sending..." : "Send message"}
                    </button>

                    <a
                      href={githubUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-[13.5px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Prefer GitHub? Open an issue
                      <ArrowUpRight className="size-3.5" aria-hidden />
                    </a>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
