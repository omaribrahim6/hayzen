export type FeedbackKind = "university" | "bug" | "idea" | "general";

export interface FeedbackPayload {
  readonly kind: FeedbackKind;
  readonly school?: string;
  readonly countRequest?: boolean;
  readonly lms?: string;
  readonly sis?: string;
  readonly subject?: string;
  readonly platform?: string;
  readonly email?: string;
  readonly message?: string;
  readonly website?: string;
  readonly startedAt: number;
}

export type SubmitResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export async function submitFeedback(payload: FeedbackPayload): Promise<SubmitResult> {
  try {
    const res = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (res.ok && json.ok) {
      return { ok: true };
    }
    return {
      ok: false,
      error:
        json.error ||
        (res.status === 429
          ? "Too many submissions from your connection. Please try again later."
          : "Could not send right now. Please try again or use GitHub."),
    };
  } catch {
    return {
      ok: false,
      error: "Could not reach the server. Please check your connection or use GitHub.",
    };
  }
}
