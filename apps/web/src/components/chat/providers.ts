import type { AiProviderId, ProviderConfig, ReasoningEffort } from "@hayzen/contracts";
import { useCallback, useEffect, useState } from "react";
import { useHayzen } from "~/state/store";

export const PROVIDER_SHORT: Readonly<Record<AiProviderId, string>> = {
  chatgpt_oauth: "ChatGPT",
  claude_cli: "Claude Code",
  agy_cli: "Antigravity",
  codex_cli: "Codex CLI",
  ollama: "Ollama",
  openai_compat: "OpenAI-compatible",
  anthropic: "Anthropic API",
  gemini: "Gemini API",
};

export const PROVIDER_GROUP: Readonly<Record<AiProviderId, "Subscriptions" | "Local" | "API keys">> = {
  chatgpt_oauth: "Subscriptions",
  claude_cli: "Subscriptions",
  agy_cli: "Subscriptions",
  codex_cli: "Subscriptions",
  ollama: "Local",
  openai_compat: "API keys",
  anthropic: "API keys",
  gemini: "API keys",
};

/** Quick picks only — any model string can be typed. */
export const MODEL_HINTS: Partial<Record<AiProviderId, readonly string[]>> = {
  claude_cli: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
};

/** Providers whose CLI takes a reasoning effort, the levels it takes, and the one it uses unasked. */
export const EFFORTS: Partial<Record<AiProviderId, { readonly levels: readonly ReasoningEffort[]; readonly fallback: ReasoningEffort }>> = {
  claude_cli: { levels: ["low", "medium", "high", "xhigh", "max"], fallback: "medium" },
  codex_cli: { levels: ["low", "medium", "high", "xhigh"], fallback: "medium" },
};

export const EFFORT_LABEL: Readonly<Record<ReasoningEffort, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

export function isReady(p: ProviderConfig): boolean {
  return p.enabled && (p.hasKey || !p.requiresKey);
}

export interface ComposerPrefs {
  readonly providerId: AiProviderId | null;
  readonly models: Partial<Record<AiProviderId, string>>;
  readonly efforts: Partial<Record<AiProviderId, ReasoningEffort>>;
}

const PREFS_KEY = "hayzen.composer.v1";

function loadPrefs(): ComposerPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ComposerPrefs>;
      return { providerId: parsed.providerId ?? null, models: parsed.models ?? {}, efforts: parsed.efforts ?? {} };
    }
  } catch {
    // ignore
  }
  return { providerId: null, models: {}, efforts: {} };
}

function savePrefs(p: ComposerPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // ignore
  }
}

export function useProviders() {
  const { transport, mode } = useHayzen();
  const [providers, setProviders] = useState<ReadonlyArray<ProviderConfig> | null>(null);
  const [prefs, setPrefsState] = useState<ComposerPrefs>(loadPrefs);
  useEffect(() => {
    let alive = true;
    transport.call("ai.providers.list").then(
      (l) => alive && setProviders(l),
      () => alive && setProviders([]),
    );
    return () => {
      alive = false;
    };
  }, [transport]);
  const setPrefs = useCallback((p: ComposerPrefs) => {
    setPrefsState(p);
    savePrefs(p);
  }, []);
  const ready = (providers ?? []).filter(isReady);
  const selected =
    ready.find((p) => p.id === prefs.providerId) ?? ready.find((p) => p.isDefault) ?? ready[0] ?? null;
  const model = selected ? (prefs.models[selected.id] ?? selected.model) : "";
  const effort = selected ? prefs.efforts[selected.id] : undefined;
  return { providers, ready, selected, model, effort, prefs, setPrefs, offline: mode === "offline" };
}

export type ProviderState = ReturnType<typeof useProviders>;

