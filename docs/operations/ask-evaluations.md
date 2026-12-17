# Evaluating Ask

Run the focused grade, citation, outline and study checks from the repository root:

```sh
pnpm --filter @hayzen/server test src/ai/evals/ask-quality.test.ts
```

The default run uses an in-process, scripted streaming model and a fresh synthetic SQLite semester for each case. There is no account, key, real course data, network model call or model download. It uses Hayzen’s actual chat service, provider SDK tool loop, tool registry, persistence and final answer parser. The regular test suite includes this gate.

| Gate              | Observable failure                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grade + follow-up | The grade answer skips the calculator, misses the 80% weighted hurdle, overuses tools, or loses context for a one-question study quiz.                      |
| Source honesty    | The saved answer retains a nonexistent citation or a citation obtained only on a previous turn.                                                             |
| Outline + figure  | Replaying a proposal creates two Inbox changes, approves one, treats course text as system content, or renders a figure without reading its page this turn. |
| Tool budget       | A repetitive model response can cause a twenty-first step.                                                                                                  |

## Optional local model run

Start Ollama separately with a **locally installed**, tool-capable model. In a POSIX shell:

```sh
HAYZEN_EVAL_LIVE=ollama HAYZEN_EVAL_MODEL='<installed-local-model>' pnpm --filter @hayzen/server test src/ai/evals/ask-quality.test.ts
```

PowerShell: set `$env:HAYZEN_EVAL_LIVE = "ollama"` and `$env:HAYZEN_EVAL_MODEL` to the local model tag, run the focused command, and remove both variables afterward. The test addresses only Ollama’s standard loopback port. Do not choose an Ollama cloud model or route the service to a hosted backend. No cloud credentials are read by the harness. Each user turn times out after 65 seconds. A missing server/model, timeout, undesired tool call, or bad answer fails the run; nothing quietly substitutes the scripted provider. No provider is contacted by default.

For model comparisons, repeat on the same checkout and fixture, and record the exact Ollama tag, test results and failure stage. The two live cases score the actual model on the grade question and study follow-up, then on reading a specific page, proposing an outline policy and avoiding a duplicate on a later turn. Assertions use known outcomes, not exact prose. The other fixtures deliberately inject scripted model outputs to verify application invariants, not model intelligence. This is a synthetic regression signal, not a general quality rating, measure of cost, or guarantee of prompt-injection resistance.
