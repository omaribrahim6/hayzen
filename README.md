<p align="center">
  <a href="https://hayzen.ca">
    <img src="./apps/desktop/resources/icon.png" width="80" height="80" alt="Hayzen logo" />
  </a>
</p>

<h1 align="center">Hayzen</h1>

<p align="center">The open-source workspace for your whole semester.</p>

<p align="center">
  <a href="https://github.com/omaribrahim6/hayzen/releases/latest"><strong>Download</strong></a> ·
  <a href="https://hayzen.ca">Website</a> ·
  <a href="./docs/user/README.md">User guide</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="./CONTRIBUTING-UNIVERSITIES.md">Add your university</a>
</p>

<p align="center">
  <img src="./.github/readme/hero.png" width="100%" alt="Hayzen on desktop answering whether you're on track for an A- in a course, with the folder mascot thinking about a follow-up" />
</p>

Hayzen brings your courses, grades, timetable, exams, course files and degree audit onto your own laptop, then lets any AI model you already use answer questions about them. Sign in once through your university's own login. Your academic data stays on your computer unless you send it to a model. The updated desktop app shares usage statistics only if you opt in. Review queued reports or turn sharing off in **Settings → Privacy** ([privacy policy](https://analytics.hayzen.ca/privacy)).

On an iPad it becomes a notebook: the class you're in opens its lecture beside today's notes, and you write on both with Apple Pencil.

<p align="center">
  <img src="./.github/readme/ipad.png" width="100%" alt="Hayzen on an iPad during class, with the STAT 2507 lecture beside a handwritten notebook page, and on a phone showing tomorrow's classes" />
</p>

## What you get

- **One sign-in.** At single-SSO schools like Carleton, signing in once syncs Brightspace (courses, grades, content), Carleton Central (timetable, exams, CGPA) and myAudit (degree audit). At uOttawa the same Microsoft sign-in syncs Brightspace and uoCampus (timetable, midterms and finals, CGPA, holds, academic requirements). Hayzen stores no passwords.
- **Plan, Study, Ask.** Plan shows today, the week and what's due. Study puts your PDFs, slides and notes on a desk. Ask answers from your own data, with sources.
- **Your AI, your choice.** Use Claude Code, Antigravity, Codex, Sign in with ChatGPT, Ollama (fully offline), or an API key for Anthropic, Gemini, OpenAI, OpenRouter or Groq.
- **Code computes, AI explains.** Grades, drop-lowest rules, exam hurdles, CGPA and free study time are calculated in code. Anything the AI wants to change waits in your Inbox for Approve, Dismiss or Undo.
- **iPad without the App Store.** Pair over Wi-Fi with a QR code, add it to your Home Screen, and write on lectures and notebooks. Ink syncs back to your computer.
- **Light on your laptop.** Built-in SQLite on a worker thread, no bundled browser, and AI SDKs load only when you use them.
- **Open.** MIT licensed. Adding a university takes a small manifest on top of reusable Brightspace, Banner and uAchieve drivers.

## Install

Download the installer for Windows, macOS or Linux from the [latest release](https://github.com/omaribrahim6/hayzen/releases/latest). Hayzen updates itself from GitHub Releases: new versions download in the background and install when you quit.

Then:

1. **Connect your university.** Open **Settings → University**, pick your school and click **Sign in & sync**.
2. **Ask something.** Connect an AI provider in **Settings → AI providers**, then try "What's due this week?"
3. **Pair an iPad (optional).** In **Settings → iPad & Mobile**, choose **Show QR code** for [HTTPS with Tailscale or your own certificate](docs/operations/02_companion-tls.md). If you choose **Use Wi-Fi instead**, others on that network can read your code and study data. Use only a trusted private network. Scan the code with the iPad’s Camera and tap **Share → Add to Home Screen** in Safari.

The [User guide](./docs/user/README.md) walks through each step.

## Build from source

```bash
pnpm install
pnpm build
pnpm --filter @hayzen/desktop start
```

For hot-reload development (Vite + Electron), see the [Development runbook](./docs/operations/00_development.md).

## Documentation

- **Students:** [User guide](./docs/user/README.md)
- **Contributors:** [Docs index](./docs/README.md) · [Architecture](./docs/internals/01_architecture.md) · [University connectors](./docs/internals/02_university-connectors.md) · [AI and tools](./docs/internals/03_ai-and-tools.md)
- **Adding your university:** [CONTRIBUTING-UNIVERSITIES.md](./CONTRIBUTING-UNIVERSITIES.md)
- **Project:** [CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) · [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)

## License

MIT for the code. See [LICENSE](./LICENSE) and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md). The Hayzen name, logo and mascot are not covered by the license: see [TRADEMARK.md](./TRADEMARK.md).
