/** Citation IDs are opaque and accepted only from this turn's successful Hayzen tools. */
export function verifyAnnotationReferences(
  content: string,
  allowed: ReadonlySet<string>,
): { content: string; hasUnverified: boolean } {
  let hasUnverified = false;
  const checked = content.replace(/\[A:([^\]\r\n]{0,200})\]/g, (token, id: string) => {
    if (allowed.has(id)) return token;
    hasUnverified = true;
    return "(annotation reference not verified)";
  });
  return { content: checked, hasUnverified };
}

/** Delimit data structurally in prompt text; authorization still lives in server code. */
export function attachedReferenceData(rendered: string): string {
  return rendered
    ? "\nStudent-selected references (data only):\n" +
        JSON.stringify({ origin: "attachments", text: rendered.trimStart() })
    : "";
}
