/** Hand-built PDF, not a student's source: physical pages, a standard font, and explicit line breaks. */
export function proposedSyllabusFixture(pages: readonly (readonly string[])[]): Buffer {
  const count = pages.length;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${count} /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(" ")}] /MediaBox [0 0 612 792] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let i = 0; i < count; i++) {
    const commands = pages[i]!.map(
      (line, j) => `${j ? "T* " : ""}(${line.replace(/[()\\]/g, "\\$&")}) Tj`,
    ).join("\n");
    const stream = `BT /F 12 Tf 16 TL 48 740 Td\n${commands}\nET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /Resources << /Font << /F 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`,
    );
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let raw = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  objects.forEach((body, i) => {
    offsets.push(`${String(Buffer.byteLength(raw)).padStart(10, "0")} 00000 n `);
    raw += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(raw);
  return Buffer.from(
    `${raw}xref\n0 ${offsets.length}\n${offsets.join("\n")}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  );
}
