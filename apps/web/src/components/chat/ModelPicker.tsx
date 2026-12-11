import type { AiProviderId, ProviderConfig } from "@hayzen/contracts";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon, SearchIcon, Settings2Icon, SparklesIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { cn } from "~/lib/utils";
import { ComposerControl } from "./ComposerControl";
import { ProviderLogo } from "~/components/ProviderLogo";
import { isReady, MODEL_HINTS, PROVIDER_GROUP, PROVIDER_SHORT, type ProviderState } from "./providers";

/**
 * Provider + model picker in the composer footer. Layout follows t3code's ProviderModelPicker
 * (apps/web/src/components/chat/ProviderModelPicker.tsx, MIT): models on the left, providers
 * in a muted side column on the right, opening upwards from a ComposerControl trigger.
 */
export function ModelPicker({ state, disabled }: { readonly state: ProviderState; readonly disabled: boolean }) {
  const navigate = useNavigate();
  const { providers, selected, model, prefs, setPrefs } = state;
  const [open, setOpen] = useState(false);
  const [browsing, setBrowsing] = useState<AiProviderId | null>(null);
  const [query, setQuery] = useState("");

  const browsed: ProviderConfig | null =
    (providers ?? []).find((p) => p.id === (browsing ?? selected?.id)) ?? selected ?? null;
  const browsedModel = browsed ? (prefs.models[browsed.id] ?? browsed.model) : "";

  const models = useMemo(() => {
    if (!browsed) return [];
    const all = [browsed.model, ...(MODEL_HINTS[browsed.id] ?? []), prefs.models[browsed.id] ?? ""].filter(Boolean);
    const unique = Array.from(new Set(all));
    const q = query.trim().toLowerCase();
    return q ? unique.filter((m) => m.toLowerCase().includes(q)) : unique;
  }, [browsed, prefs.models, query]);

  const custom = query.trim();
  const showCustom = browsed !== null && custom.length > 0 && !models.includes(custom);

  const choose = (provider: ProviderConfig, modelId: string) => {
    const models = { ...prefs.models };
    if (!modelId || modelId === provider.model) delete models[provider.id];
    else models[provider.id] = modelId;
    setPrefs({ providerId: provider.id, models });
    setOpen(false);
  };

  const groups = (["Subscriptions", "Local", "API keys"] as const)
    .map((group) => ({ group, items: (providers ?? []).filter((p) => PROVIDER_GROUP[p.id] === group) }))
    .filter((g) => g.items.length > 0);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setBrowsing(null);
          setQuery("");
        }
      }}
    >
      <PopoverTrigger
        render={
          <ComposerControl
            size="sm"
            disabled={disabled}
            aria-label={selected ? `${PROVIDER_SHORT[selected.id]}, ${model}` : "Choose an AI provider"}
            className="min-w-0 max-w-56 shrink justify-between whitespace-nowrap"
          />
        }
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {selected ? <ProviderLogo id={selected.id} /> : <SparklesIcon aria-hidden="true" className="size-4 text-primary" />}
          <span data-composer-control-label className="min-w-0 truncate">
            {selected ? model || PROVIDER_SHORT[selected.id] : "Choose AI"}
          </span>
        </span>
        <ChevronDownIcon aria-hidden="true" data-composer-control-chevron className="size-3.5 opacity-60" />
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" sideOffset={8} padding="none" className="w-[min(32rem,calc(100vw-2rem))]">
        <div className="flex h-86 min-h-0 max-sm:h-auto max-sm:flex-col">
          <div className="flex min-w-0 flex-1 flex-col">
            <label className="flex h-10 items-center gap-2 border-b border-border/70 px-3 text-muted-foreground">
              <SearchIcon className="size-4 shrink-0" aria-hidden="true" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && browsed && isReady(browsed)) {
                    e.preventDefault();
                    choose(browsed, models[0] ?? custom);
                  }
                }}
                placeholder={browsed ? `Search or type a ${PROVIDER_SHORT[browsed.id]} model…` : "Search models…"}
                spellCheck={false}
                aria-label="Search models"
                className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
            </label>
            <div className="min-h-0 flex-1 overflow-y-auto p-1">
              {!browsed ? (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">No AI providers yet.</p>
              ) : !isReady(browsed) ? (
                <div className="px-3 py-6 text-center text-sm text-muted-foreground">
                  <p>{PROVIDER_SHORT[browsed.id]} isn't set up yet.</p>
                  <button
                    type="button"
                    className="mt-2 font-medium text-foreground underline-offset-4 hover:underline"
                    onClick={() => {
                      setOpen(false);
                      void navigate({ to: "/settings", hash: "ai" });
                    }}
                  >
                    Set it up in Settings
                  </button>
                </div>
              ) : (
                <>
                  {models.map((m) => {
                    const active = selected?.id === browsed.id && m === browsedModel;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => choose(browsed, m)}
                        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
                      >
                        <span className="min-w-0 flex-1 truncate">{m}</span>
                        {m === browsed.model && <span className="text-xs text-muted-foreground">default</span>}
                        {active && <CheckIcon className="size-4 text-primary" aria-label="Selected" />}
                      </button>
                    );
                  })}
                  {showCustom && (
                    <button
                      type="button"
                      onClick={() => choose(browsed, custom)}
                      className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        Use <span className="font-mono">{custom}</span>
                      </span>
                      <kbd className="text-xs text-muted-foreground">Enter</kbd>
                    </button>
                  )}
                  {models.length === 0 && !showCustom && (
                    <p className="px-3 py-6 text-center text-sm text-muted-foreground">No matching models.</p>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="flex min-h-0 w-48 flex-col border-l border-border/70 bg-muted/40 max-sm:h-64 max-sm:w-full max-sm:border-t max-sm:border-l-0">
            <div className="min-h-0 flex-1 overflow-y-auto p-1">
              {groups.map(({ group, items }) => (
                <div key={group} className="pb-1">
                  <p className="px-2.5 pt-2 pb-1 text-xs font-medium text-muted-foreground">{group}</p>
                  {items.map((p) => {
                    const ready = isReady(p);
                    const current = browsed?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setBrowsing(p.id);
                          setQuery("");
                        }}
                        className={cn(
                          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent",
                          current && "bg-accent",
                        )}
                      >
                        <ProviderLogo id={p.id} className={cn("size-3.5", !ready && "opacity-45 grayscale")} />
                        <span className={cn("min-w-0 flex-1 truncate", !ready && "text-muted-foreground")}>
                          {PROVIDER_SHORT[p.id]}
                        </span>
                        {selected?.id === p.id && <CheckIcon className="size-3.5 text-primary" aria-label="In use" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                void navigate({ to: "/settings", hash: "ai" });
              }}
              className="flex h-9 shrink-0 cursor-pointer items-center gap-2 border-t border-border/70 px-3 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground"
            >
              <Settings2Icon className="size-4" aria-hidden="true" /> Manage providers
            </button>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
