import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyBlock({
  text,
  prompt = "$ ",
  label,
}: {
  text: string;
  prompt?: string;
  label: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = () => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  return (
    <div className="overflow-hidden rounded-2xl border-[1.5px] border-border bg-[#060606]">
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {label}
        </span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-[12px] font-medium text-foreground/80 transition-colors hover:border-border-strong hover:text-foreground"
          aria-label={copied ? "Copied" : "Copy snippet"}
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-5 font-mono text-[13px] leading-7 text-foreground/85">
        {text.split("\n").map((line, idx) => (
          <div key={`${idx}-${line}`}>
            {prompt && <span className="select-none text-muted-foreground">{prompt}</span>}
            {line}
          </div>
        ))}
      </pre>
    </div>
  );
}
