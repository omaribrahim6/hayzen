import { expect, it, vi } from "vitest";
import { downloadMaterial } from "./download";

it("sends the credential only in the request header and downloads a blob", async () => {
  const anchor = { download: "", href: "", click: vi.fn() };
  const request = vi.fn(async (_url: URL, _init: RequestInit) => new Response("document"));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("document", { createElement: () => anchor });
  try {
    await downloadMaterial("lecture.pdf", "http://127.0.0.1:3000/files/abc?token=test");
    const [url, init] = request.mock.calls[0]!;
    expect(url.href).toBe("http://127.0.0.1:3000/files/abc");
    expect(init).toMatchObject({ headers: { authorization: "Bearer test" }, redirect: "error" });
    expect(anchor.href).toMatch(/^blob:/);
    expect(anchor.download).toBe("lecture.pdf");
    expect(anchor.click).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
