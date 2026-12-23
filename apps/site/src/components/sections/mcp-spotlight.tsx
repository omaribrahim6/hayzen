import { ArrowRight, KeyRound, ShieldCheck, Terminal } from "lucide-react";
import { Link } from "@/lib/router";
import { MCP_TOOL_COUNT } from "@/lib/site";

const SAMPLE_CALL = `POST http://127.0.0.1:<port>/mcp
Authorization: Bearer <local-token>

{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "simulate_grade",
    "arguments": {
      "courseId": "course_demo_comp3005",
      "targetPercent": 77
    }
  }
}`;

const SAMPLE_RESULT = `{
  "courseCode": "COMP 3005",
  "targetLetter": "B+",
  "summary": {
    "earned": 33.4,
    "remainingWeight": 60,
    "requiredForTarget": 72.67,
    "maximumPossible": 96
  },
  "examBlocked": false
}`;

export function McpSpotlight() {
  return (
    <section id="mcp" className="paper-band section-pad border-t-[1.5px] border-border">
      <div className="wrap">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5">
            <p className="eyebrow">Local MCP &amp; Bring Your Own AI</p>
            <h2 className="poster mt-3 text-[clamp(2.25rem,1.4rem+3.2vw,4.1rem)]">
              Connect Claude, Codex, or Ollama to your semester.
            </h2>
            <p className="mt-5 text-[16px] leading-relaxed text-muted-foreground">
              Use Hayzen's built-in chat with your existing local CLI subscriptions, ChatGPT OAuth,
              Ollama, or encrypted API keys. Or turn on the loopback MCP server to give external
              coding and research agents read-only access to the same semester.
            </p>

            <ul className="mt-8 space-y-4 border-y border-border py-6 text-[14.5px]">
              <li className="flex items-start gap-3">
                <Terminal className="mt-0.5 size-4 flex-none text-foreground" aria-hidden />
                <span className="text-muted-foreground">
                  <strong className="font-semibold text-foreground">
                    {MCP_TOOL_COUNT} read-only tools:
                  </strong>{" "}
                  timetable, exam rooms, grade simulations, degree audit, study slots, and course
                  files.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 size-4 flex-none text-foreground" aria-hidden />
                <span className="text-muted-foreground">
                  <strong className="font-semibold text-foreground">Off by default:</strong>{" "}
                  loopback-only JSON-RPC 2.0 with constant-time bearer token auth.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <KeyRound className="mt-0.5 size-4 flex-none text-foreground" aria-hidden />
                <span className="text-muted-foreground">
                  <strong className="font-semibold text-foreground">Secrets stay sealed:</strong>{" "}
                  API keys and OAuth tokens are OS-encrypted and never enter the renderer or LLM
                  context.
                </span>
              </li>
            </ul>

            <div className="mt-7">
              <Link to="/mcp" className="btn-ghost">
                Explore MCP &amp; all {MCP_TOOL_COUNT} tools
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          </div>

          <div className="space-y-4 lg:col-span-7">
            <div className="overflow-hidden rounded-2xl border-[1.5px] border-border bg-[#050505]">
              <div className="flex items-center justify-between border-b border-border px-5 py-3 font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                <span>Request · Loopback MCP</span>
                <span>JSON-RPC 2.0</span>
              </div>
              <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-6 text-foreground/85">
                {SAMPLE_CALL}
              </pre>
            </div>

            <div className="overflow-hidden rounded-2xl border-[1.5px] border-border bg-[#050505]">
              <div className="flex items-center justify-between border-b border-border px-5 py-3 font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                <span>Response · Demo semester</span>
                <span>Excerpt, rounded</span>
              </div>
              <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-6 text-foreground/85">
                {SAMPLE_RESULT}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
