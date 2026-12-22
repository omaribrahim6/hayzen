import { ArrowUpRight, KeyRound, Lock, ShieldCheck, Terminal } from "lucide-react";
import { CopyBlock } from "@/components/copy-block";
import { Link } from "@/lib/router";
import { MCP_TOOL_COUNT, MCP_TOOL_GROUPS, SECURITY_URL, USER_GUIDE_URL } from "@/lib/site";

const MCP_CONFIG_SNIPPET = `{
  "mcpServers": {
    "hayzen": {
      "url": "http://127.0.0.1:<port>/mcp",
      "headers": {
        "Authorization": "Bearer <token-from-hayzen-settings>"
      }
    }
  }
}`;

const PROVIDER_MODES = [
  {
    title: "Local CLI subscriptions",
    badge: "No API key",
    body: "Reuse your existing Claude Code (claude), Antigravity / Gemini (agy), or Codex (codex) CLI login already on your laptop.",
  },
  {
    title: "Sign in with ChatGPT",
    badge: "OAuth",
    body: "Connect your ChatGPT plan directly without managing API keys. Tokens stay encrypted in OS safeStorage.",
  },
  {
    title: "Ollama (100% offline)",
    badge: "Free & private",
    body: "Run local tool-capable models on 127.0.0.1:11434 so not a single syllabus or grade ever leaves your computer.",
  },
  {
    title: "Bring your own API key",
    badge: "Encrypted",
    body: "Use Anthropic, Google Gemini, OpenAI, OpenRouter, or Groq. Keys are stored in your OS keychain/DPAPI and never exposed to the renderer.",
  },
] as const;

export function McpPage() {
  return (
    <div className="pb-20">
      <section className="pt-14 sm:pt-20">
        <div className="wrap">
          <div className="grid gap-10 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-8">
              <p className="eyebrow">MCP Server &amp; AI Architecture</p>
              <h1 className="poster mt-3 text-[clamp(2.9rem,1.4rem+5.2vw,5.6rem)]">
                Your semester, exposed over local MCP.
              </h1>
              <p className="mt-5 max-w-[58ch] text-[17px] leading-relaxed text-muted-foreground">
                Hayzen's built-in Ask and the optional local MCP server share one set of tools over
                your SQLite database. External clients get the {MCP_TOOL_COUNT} read-only ones.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 lg:col-span-4 lg:justify-end">
              <Link to="/downloads" className="btn-primary">
                Download Hayzen
              </Link>
              <a href={SECURITY_URL} target="_blank" rel="noreferrer" className="btn-ghost">
                Security model
                <ArrowUpRight className="size-4" aria-hidden />
              </a>
            </div>
          </div>

          <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PROVIDER_MODES.map((m) => (
              <div key={m.title} className="card flex flex-col justify-between p-6">
                <div>
                  <span className="rounded-md border border-border bg-black px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                    {m.badge}
                  </span>
                  <h2 className="mt-4 font-display text-[20px] font-bold tracking-[-0.02em]">
                    {m.title}
                  </h2>
                  <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">{m.body}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-16 grid gap-10 border-t-[1.5px] border-border pt-14 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5">
              <p className="eyebrow">Set up MCP</p>
              <h2 className="poster mt-3 text-[clamp(2rem,1.4rem+2.2vw,3.1rem)]">
                Loopback-only, off by default.
              </h2>
              <p className="mt-4 text-[15.5px] leading-relaxed text-muted-foreground">
                Turn on the local MCP server in{" "}
                <strong className="text-foreground">Settings → Local MCP</strong> to get your
                loopback endpoint and bearer token. Any MCP-compatible client can then query your
                courses, timetable, exam rooms, and grade simulations directly.
              </p>

              <ul className="mt-7 space-y-4 border-y border-border py-5 text-[14.5px]">
                <li className="flex items-start gap-3">
                  <Lock className="mt-0.5 size-4 flex-none" aria-hidden />
                  <span className="text-muted-foreground">
                    Binds to <code className="font-mono text-foreground">127.0.0.1</code> only with
                    constant-time bearer token verification.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <ShieldCheck className="mt-0.5 size-4 flex-none" aria-hidden />
                  <span className="text-muted-foreground">
                    Read-only. MCP clients can look things up and run what-ifs. Suggesting an edit
                    is only possible from Ask inside Hayzen, and waits in your Inbox for approval.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <KeyRound className="mt-0.5 size-4 flex-none" aria-hidden />
                  <span className="text-muted-foreground">
                    University cookies, API keys, and OAuth tokens never appear in tool responses.
                  </span>
                </li>
              </ul>
            </div>

            <div className="space-y-4 lg:col-span-7">
              <CopyBlock
                label="Stateless HTTP JSON-RPC 2.0 client config"
                prompt=""
                text={MCP_CONFIG_SNIPPET}
              />
              <div className="card flex items-center justify-between gap-4 p-5">
                <div className="flex items-center gap-3">
                  <Terminal className="size-4 flex-none text-muted-foreground" aria-hidden />
                  <span className="text-[14px] text-muted-foreground">
                    Supports MCP protocol versions{" "}
                    <code className="font-mono text-foreground">2025-11-25</code>,{" "}
                    <code className="font-mono text-foreground">2025-06-18</code>, and{" "}
                    <code className="font-mono text-foreground">2024-11-05</code>.
                  </span>
                </div>
                <a
                  href={USER_GUIDE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-[13.5px] font-medium text-foreground underline underline-offset-4"
                >
                  Docs
                </a>
              </div>
            </div>
          </div>

          <div className="mt-16 border-t-[1.5px] border-border pt-14">
            <p className="eyebrow">Tool catalog</p>
            <h2 className="poster mt-3 text-[clamp(2rem,1.4rem+2.4vw,3.4rem)]">
              {MCP_TOOL_COUNT} read-only tools, zero invented math.
            </h2>
            <p className="mt-4 max-w-[58ch] text-[15.5px] leading-relaxed text-muted-foreground">
              Grades, CGPA, conflicts, and free time are calculated by tested code from your synced
              syllabi, gradebook, and official records, so the model never does the arithmetic.
            </p>

            <div className="mt-10 grid gap-5 lg:grid-cols-2">
              {MCP_TOOL_GROUPS.map((g) => (
                <div key={g.group} className="card p-6 sm:p-7">
                  <h3 className="eyebrow">{g.group}</h3>
                  <dl className="mt-4 divide-y divide-border">
                    {g.tools.map((t) => (
                      <div key={t.name} className="py-3.5 first:pt-0 last:pb-0">
                        <dt className="font-mono text-[13.5px] font-semibold text-foreground">
                          {t.name}
                        </dt>
                        <dd className="mt-1 text-[14px] leading-relaxed text-muted-foreground">
                          {t.desc}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
