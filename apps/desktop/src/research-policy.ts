const researchHosts = [
  "duckduckgo.com", "www.youtube.com", "youtube.com", "youtu.be", "m.youtube.com",
  "en.wikipedia.org", "www.khanacademy.org", "docs.python.org", "ocw.mit.edu",
];
export function allowedPage(raw: string, research = false, university?: string) {
  try {
    const url = new URL(raw);
    if (url.username || url.password || raw.length > 2048 || !["https:", "http:"].includes(url.protocol)) return false;
    if (research) return url.protocol === "https:" && !url.port && researchHosts.includes(url.hostname);
    if (university) return url.origin === university && !/logout|signout/i.test(url.pathname);
    return true;
  } catch { return false; }
}

export function searchUrl(text: string, youtube = false) {
  return (youtube ? "https://www.youtube.com/results?search_query=" : "https://duckduckgo.com/?q=") + encodeURIComponent(text);
}
