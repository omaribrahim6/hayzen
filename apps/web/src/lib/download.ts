/** Saves text as a file through the browser's download flow (works in the desktop app too). */
export function downloadText(fileName: string, text: string, mime: string): void {
  downloadBlob(fileName, new Blob([text], { type: mime }));
}

export async function downloadMaterial(fileName: string, source: string): Promise<void> {
  const url = new URL(source);
  const token = url.searchParams.get("token");
  url.searchParams.delete("token");
  const response = await fetch(url, {
    redirect: "error",
    headers: token ? { authorization: "Bearer " + token } : {},
  });
  if (!response.ok) throw new Error("Could not download the original file.");
  downloadBlob(fileName, await response.blob());
}

function downloadBlob(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
