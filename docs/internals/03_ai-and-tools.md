# AI Providers & Tool Architecture

Hayzen is **model-agnostic**: students can switch freely between local CLI subscriptions, ChatGPT OAuth, local Ollama models, or any API provider right inside the chat composer without lock-in.

## Provider Layer (`apps/server/src/ai/`)

| Provider ID | Mechanism | Key Required | Notes |
| --- | --- | --- | --- |
| `claude_cli` | Spawns local `claude` CLI (`stream-json`) | No | Uses student's existing Claude Code subscription; strips `CLAUDECODE` and `ELECTRON_RUN_AS_NODE`. |
| `agy_cli` | Spawns local `agy` CLI (`--output-format text --print <prompt>`) | No | Uses student's existing Antigravity / Google subscription. |
| `codex_cli` | Spawns local `codex exec --json -` | No | Uses student's existing Codex / ChatGPT CLI login. |
| `chatgpt_oauth` | OpenAI dynamic-client OAuth (`PKCE S256` + loopback callback) | No | Access/refresh tokens encrypted in `SecretStore`. |
| `ollama` | Local OpenAI-compatible HTTP (`127.0.0.1:11434/v1`) | No | 100% offline local inference. |
| `openai_compat` | OpenAI / OpenRouter / Groq / LM Studio | Yes | Stored encrypted in `SecretStore`. |
| `anthropic` | Anthropic API (`@ai-sdk/anthropic`) | Yes | Lazy-imported on first invocation. |
| `gemini` | Google AI Studio (`@ai-sdk/google`) | Yes | Lazy-imported on first invocation. |

## Shared 13-Tool Registry (`apps/server/src/tools/registry.ts`)

Both **Ask Hayzen** (`chat.send`) and the opt-in **local MCP server** (`/mcp`) share one tool catalog (`HAYZEN_TOOLS`). Read-only tools are exposed to MCP; `propose_change` (`readOnly: false`) is available only inside Hayzen chat and creates a pending Inbox `Change` rather than mutating directly.

Key tools:
- **Daily & Search:** `get_today`, `search_semester`, `get_course`, `get_assessment`, `get_source`
- **Timetable & Study Planning:** `get_class_schedule`, `find_study_slots`
- **Exams, Transcript & Degree Progress:** `get_exam_schedule` (includes tight/back-to-back crunch detection), `get_transcript_and_cgpa`, `get_degree_audit`
- **Deterministic Calculators:** `simulate_grade`, `simulate_cgpa`
- **Approval-Gated Edits:** `propose_change`

Local CLI providers (`claude_cli`, `agy_cli`, `codex_cli`) receive a deterministic, pre-computed academic snapshot via `buildSemesterContext()` in [`apps/server/src/ai/local-cli.ts`](../../apps/server/src/ai/local-cli.ts) containing course standings, timetable, open study slots, official exams, transcript/CGPA, holds, degree audit, and archived `[S:<id>]` sources.

## Citation Verification

Every assistant message passes through `verifyCitations()` (`packages/core/src/citations.ts`) against the exact set of `SourceId`s returned by tools (or included in context) during that turn. Unknown `[S:...]` references are stripped and recorded as `unverifiedClaims: true`.

## Practice Quizzes (`quiz.generate`, added 2026-12-10)

The one AI call outside chat. `apps/server/src/ai/quiz.ts` gives the default provider evenly spaced page text (20k chars max, so `agy_cli` fits its Windows argument cap) and asks for JSON. `parseQuizReply()` then drops any question with a broken answer key, repeated choices, or a `materialId`/`pageNumber` it was not given, and never repairs one by guessing. Grading (`gradeQuiz`) and the flashcards made from misses (`quizMissToFlashcard`) are plain code in `packages/core/src/quiz.ts`, run in the renderer. Quizzes are not stored, and paired devices cannot call this method.

## Adding a New Tool or Provider

1. **New tool:** Add a `defineTool(...)` entry in [`apps/server/src/tools/registry.ts`](../../apps/server/src/tools/registry.ts), keep all math inside `@hayzen/core`, mark `readOnly: true` unless it creates an Inbox proposal, update `buildSystemPrompt()` in `service.ts`, and add a test in `apps/server/src/server.test.ts`.
2. **New provider:** Add the ID to `AiProviderIdSchema` (`packages/contracts/src/ai.ts`), register metadata & lazy factory in `apps/server/src/ai/providers.ts`, update the Settings blurb in `apps/web/src/routes/settings.tsx`, and verify secrets never leak in `apps/server/src/ai/ai.test.ts`.
