/** Shared PDF index metadata; safe to use without importing the extraction worker. */
export const PDF_TEXT_VERSION = 1;

export function isPdfDocument(mime: string, fileName: string): boolean {
  return mime.toLowerCase().includes("pdf") || fileName.toLowerCase().endsWith(".pdf");
}
