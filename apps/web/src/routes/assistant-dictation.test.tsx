import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import AssistantPage from "./assistant";

const env = vi.hoisted(() => ({ isElectron: false }));
vi.mock("~/env", () => env);
vi.mock("@tanstack/react-router", () => ({
  useSearch: () => ({ thread: "loading" }),
  useNavigate: () => vi.fn(),
}));
vi.mock("~/state/store", () => ({
  useHayzen: () => ({ transport: {}, status: { kind: "open" } }),
  useUi: () => ({}),
  useStudy: () => ({ composerContext: [], sideView: { open: false } }),
  useNow: () => 0,
}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  env.isElectron = false;
});

it("offers dictation only in the browser composer", () => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  expect(renderToStaticMarkup(<AssistantPage />)).toContain('aria-label="Dictate"');
  env.isElectron = true;
  const desktop = renderToStaticMarkup(<AssistantPage />);
  expect(desktop).toContain('aria-label="Message Hayzen"');
  expect(desktop).not.toContain('aria-label="Dictate"');
});
