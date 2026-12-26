import { useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, CheckCircle2, Loader2, Send } from "lucide-react";
import { Select, type SelectOption } from "@/components/select";
import { UniversityCard } from "@/components/university-card";
import { submitFeedback } from "@/lib/feedback";
import { ISSUES_URL, UNIVERSITIES_GUIDE_URL } from "@/lib/site";
import {
  ADAPTERS,
  DRIVERS,
  schoolCount,
  UNIVERSITIES,
  UPCOMING_UNIVERSITIES,
} from "@/lib/universities";

const LMS_OPTIONS: readonly SelectOption[] = [
  { value: "Brightspace", label: "Brightspace (D2L)" },
  { value: "Canvas", label: "Canvas" },
  { value: "Moodle", label: "Moodle" },
  { value: "Blackboard", label: "Blackboard" },
  { value: "Other", label: "Other / not sure" },
];

const SIS_OPTIONS: readonly SelectOption[] = [
  { value: "Banner", label: "Banner" },
  { value: "PeopleSoft / Quest", label: "PeopleSoft" },
  { value: "Workday Student", label: "Workday Student" },
  { value: "Other", label: "Other / not sure" },
];

export function UniversitiesPage() {
  const [school, setSchool] = useState("");
  const [lms, setLms] = useState("Brightspace");
  const [sis, setSis] = useState("Banner");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [countRequest, setCountRequest] = useState(false);
  const [sentSchool, setSentSchool] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const startedAtRef = useRef(Date.now());

  const githubIssueUrl = `${ISSUES_URL}/new?${new URLSearchParams({
    title: school.trim()
      ? `[University] Add support for ${school.trim()}`
      : "[University] Add support for <your university>",
    body: [
      `University: ${school.trim() || "<name>"}`,
      `LMS: ${lms}`,
      `Student portal (SIS): ${sis}`,
      notes.trim() ? `\nNotes:\n${notes.trim()}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
    labels: "university",
  }).toString()}`;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    const res = await submitFeedback({
      kind: "university",
      school: school.trim(),
      countRequest,
      lms,
      sis,
      email: email.trim() || undefined,
      message: notes.trim() || undefined,
      website: honeypot,
      startedAt: startedAtRef.current,
    });

    setSubmitting(false);
    if (res.ok) {
      setSentSchool(school.trim());
      setCountRequest(false);
      setSchool("");
      setNotes("");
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
          <div className="grid gap-8 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-8">
              <p className="eyebrow">Universities</p>
              <h1 className="poster mt-3 text-[clamp(2.9rem,1.4rem+5.2vw,5.6rem)]">
                One SSO sign-in. Every campus portal.
              </h1>
              <p className="mt-5 max-w-[58ch] text-[17px] leading-relaxed text-muted-foreground">
                Hayzen speaks directly to the LMS, student information system, and degree audit your
                university already runs. No third-party campus APIs and no credentials stored.
              </p>
            </div>
            <div className="lg:col-span-4 lg:flex lg:justify-end">
              <a
                href={UNIVERSITIES_GUIDE_URL}
                target="_blank"
                rel="noreferrer"
                className="btn-ghost"
              >
                Contributor manifest guide
                <ArrowUpRight className="size-4" aria-hidden />
              </a>
            </div>
          </div>

          <h2 className="eyebrow mt-12">{UNIVERSITIES.length} supported schools</h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {UNIVERSITIES.map((u) => (
              <UniversityCard key={u.id} university={u} />
            ))}
          </ul>

          {UPCOMING_UNIVERSITIES.length > 0 && (
            <>
              <h2 className="eyebrow mt-10">Coming in the next update</h2>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {UPCOMING_UNIVERSITIES.map((u) => (
                  <UniversityCard key={u.id} university={u} />
                ))}
              </ul>
            </>
          )}

          <div className="mt-16 border-t-[1.5px] border-border pt-14">
            <p className="eyebrow">Platform adapters</p>
            <h2 className="poster mt-3 text-[clamp(2rem,1.4rem+2.2vw,3.1rem)]">
              Shared adapters across schools.
            </h2>
            <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {DRIVERS.map((driver) => {
                const count = schoolCount(driver);
                return (
                  <li key={driver} className="card p-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="font-display text-[17px] font-bold tracking-[-0.02em]">
                        {ADAPTERS[driver].name}
                      </h3>
                      <span className="flex-none font-mono text-[11.5px] text-muted-foreground">
                        {count === 0
                          ? "Needs a school"
                          : `${count} ${count === 1 ? "school" : "schools"}`}
                      </span>
                    </div>
                    <p className="mt-2 text-[13.5px] leading-snug text-muted-foreground">
                      {ADAPTERS[driver].detail}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="mt-16 grid gap-10 border-t-[1.5px] border-border pt-14 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <p className="eyebrow">Add your school</p>
              <h2 className="poster mt-3 text-[clamp(2rem,1.4rem+2.2vw,3.2rem)]">
                Request your university.
              </h2>
              <p className="mt-4 text-[15.5px] leading-relaxed text-muted-foreground">
                No GitHub account needed. Send your school and portal details straight to the
                maintainer, or open a manifest PR using{" "}
                <a
                  href={UNIVERSITIES_GUIDE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="text-foreground underline underline-offset-4"
                >
                  CONTRIBUTING-UNIVERSITIES.md
                </a>
                .
              </p>
            </div>

            <div className="lg:col-span-7">
              {sentSchool ? (
                <div className="card p-8">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="size-6 flex-none text-foreground" aria-hidden />
                    <h3 className="font-display text-[22px] font-bold tracking-[-0.02em]">
                      Request sent
                    </h3>
                  </div>
                  <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
                    Thanks for submitting <strong className="text-foreground">{sentSchool}</strong>.
                    We will look into its LMS and student portal adapters.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSentSchool(null)}
                    className="btn-ghost mt-6 h-10 px-4 text-[14px]"
                  >
                    Submit another school
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="card space-y-5 p-7">
                  <div className="sr-only" aria-hidden="true">
                    <label htmlFor="school-website">Website</label>
                    <input
                      id="school-website"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={honeypot}
                      onChange={(e) => setHoneypot(e.target.value)}
                    />
                  </div>

                  <div>
                    <label htmlFor="school-name" className="eyebrow block">
                      University name
                    </label>
                    <input
                      id="school-name"
                      type="text"
                      required
                      maxLength={120}
                      value={school}
                      onChange={(e) => setSchool(e.target.value)}
                      placeholder="e.g. McGill University"
                      className="mt-2 h-11 w-full rounded-xl border-[1.5px] border-border bg-black px-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/60 focus:border-foreground focus:outline-none"
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label id="school-lms-label" htmlFor="school-lms" className="eyebrow block">
                        LMS platform
                      </label>
                      <Select
                        id="school-lms"
                        labelId="school-lms-label"
                        value={lms}
                        options={LMS_OPTIONS}
                        onChange={setLms}
                        className="mt-2"
                      />
                    </div>

                    <div>
                      <label id="school-sis-label" htmlFor="school-sis" className="eyebrow block">
                        Student portal (SIS)
                      </label>
                      <Select
                        id="school-sis"
                        labelId="school-sis-label"
                        value={sis}
                        options={SIS_OPTIONS}
                        onChange={setSis}
                        className="mt-2"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="school-email" className="eyebrow block">
                      Your email (optional)
                    </label>
                    <input
                      id="school-email"
                      type="email"
                      maxLength={120}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Only if you want a reply when your school is added"
                      className="mt-2 h-11 w-full rounded-xl border-[1.5px] border-border bg-black px-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/60 focus:border-foreground focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="school-notes" className="eyebrow block">
                      Portal URLs or SSO details (optional)
                    </label>
                    <textarea
                      id="school-notes"
                      rows={3}
                      maxLength={2000}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Does one login cover LMS + timetable + degree audit?"
                      className="mt-2 w-full rounded-xl border-[1.5px] border-border bg-black p-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/60 focus:border-foreground focus:outline-none"
                    />
                  </div>

                  <label className="flex items-start gap-2 text-sm text-muted-foreground">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={countRequest}
                      onChange={(e) => setCountRequest(e.target.checked)}
                    />
                    Also count my school in Hayzen’s private request totals for 30 days. Only the
                    school name and daily count are saved there. The full request is emailed to the
                    maintainer either way.
                  </label>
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
                      {submitting ? "Sending..." : "Send request"}
                    </button>

                    <a
                      href={githubIssueUrl}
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
