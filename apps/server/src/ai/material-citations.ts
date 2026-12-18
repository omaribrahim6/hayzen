/** A material link is only actionable if that exact page contributed evidence this turn. */
export function validateMaterialCitations(
  content: string,
  pages: ReadonlySet<string>,
): {
  content: string;
  hasUnverified: boolean;
} {
  let hasUnverified = false;
  const checked = content.replace(
    /\[M:([A-Za-z0-9_.-]+):p(\d+)\]/g,
    (token: string, id: string, page: string) => {
      if (pages.has(id + ":" + Number(page))) return token;
      hasUnverified = true;
      return "(page reference not verified)";
    },
  );
  return { content: checked, hasUnverified };
}
