# Hayzen

**Your university life, understood.**

Hayzen is a **100% free, open-source, local-first AI desktop workspace** for university students. Sign in **once** through your university's built-in SSO browser (no IT admin approval needed) to bring your entire academic graph—**courses, live grades, course materials, weekly class timetable, official exam schedule & seat rows, official transcript & CGPA, holds, and degree audit**—into local SQLite on your own laptop, ready for any AI model you choose.

## Why Hayzen?

- **1-click Sign in & Sync:** On single-SSO universities (like Carleton University), signing in once syncs Brightspace (courses, grades, and content), Carleton Central (Ellucian Banner SSB timetable, exams, and CGPA), and myAudit (uAchieve degree audit) together—with zero passwords stored in Hayzen, honest zero-window session checks, and automatic companion **Lab / Tutorial** shell merging.
- **Resizable Side View & FSRS flashcards:** Open **PDF, PPTX, DOCX, and Markdown** course materials beside your chat with local **BM25 full-text search**, semantic highlights, **FSRS spaced-repetition flashcards**, and universal drag-and-drop into AI context chips.
- **Zero-App-Store iPad companion:** Pair an iPad over local Wi-Fi from **Settings → iPad & Tablets**: click **Show QR code** (which turns on local Wi-Fi access for paired tablets), scan it with the iPad's camera, and tap **Add to Home Screen** for live Apple Pencil ink and Follow-Me page sync—no Mac or Apple Developer account needed.
- **Built for any university:** Reusable platform drivers (`brightspace_d2l`, `ellucian_banner_ssb`, `uachieve_audit`) + tiny declarative manifests mean any student can add their school in under 40 lines. See [CONTRIBUTING-UNIVERSITIES.md](./CONTRIBUTING-UNIVERSITIES.md).
- **AI-first, model-agnostic:** Use your existing local subscriptions (**Claude Code**, **Antigravity / Gemini**, **Codex**), **Sign in with ChatGPT**, **Ollama** (100% offline & free), or any API key (**Anthropic**, **Gemini**, **OpenAI / OpenRouter / Groq**)—with deterministic academic tools and server-verified `[S:id]` citations.
- **Code computes, AI interprets:** Course grades, drop-lowest rules, minimum-exam hurdles, CGPA projections, and open study slots are calculated deterministically in `@hayzen/core`. AI suggestions always land in your **Inbox** with transactional Approve / Dismiss / Undo.
- **Ultra-low RAM & fast startup:** Built-in `node:sqlite` on a worker thread, zero Playwright bloat, lazy AI SDK loading, and `0 MB` idle university browser overhead.
- **Local MCP server (opt-in):** Expose your read-only academic tools to Claude Desktop, Cursor, or any local MCP client.

## Install

Download the installer for Windows, macOS or Linux from [hayzen.ca](https://hayzen.ca) or the [latest release](https://github.com/omaribrahim6/hayzen/releases/latest). Hayzen updates itself from GitHub Releases: when a new version is out, an **Update available** pill appears at the bottom of the sidebar.

## Build from source

```bash
pnpm install
pnpm build
pnpm --filter @hayzen/desktop start
```

1. **Connect your university:** Open **Settings → University**, choose your school, and click **Sign in & sync**.
2. **Study with Side View & flashcards:** Press `Ctrl+J` (`⌘+J`) to open the resizable Side View, drop any **PDF / PPTX / DOCX / Markdown** file onto the window or composer to attach it as an AI context chip, highlight passages, and review due FSRS flashcards.
3. **Pair an iPad over Wi-Fi (optional):** Open **Settings → iPad & Tablets** and click **Show QR code** (this turns on local Wi-Fi access for paired tablets, so no launch flag is needed), scan the code with the iPad's Camera app, and tap **Share → Add to Home Screen** in Safari. The link is not encrypted, so pair on a network you trust.

See the [User Guide](./docs/user/README.md) for full step-by-step instructions, and the [Development Runbook](./docs/operations/00_development.md) for hot-reload development (`Vite` + `Electron`).

## Documentation

- **Students:** [User Guide](./docs/user/README.md)
- **Contributors & Maintainers:** [Documentation Index](./docs/README.md) · [Architecture](./docs/internals/01_architecture.md) · [University Connectors](./docs/internals/02_university-connectors.md) · [AI & Tools](./docs/internals/03_ai-and-tools.md)
- **Adding Your University:** [CONTRIBUTING-UNIVERSITIES.md](./CONTRIBUTING-UNIVERSITIES.md)
- **Contributing & Governance:** [CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) · [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)

## License

MIT License — see [LICENSE](./LICENSE) and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
