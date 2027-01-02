import { runInNewContext } from "node:vm";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

interface FakeWebContents extends EventEmitter {
  url: string;
  loading: boolean;
  getURL: () => string;
  isLoading: () => boolean;
  stop: () => void;
  setWindowOpenHandler: ReturnType<typeof vi.fn>;
  executeJavaScriptInIsolatedWorld: (
    world: number,
    scripts: { code: string }[],
  ) => Promise<unknown>;
  executeJavaScript: Mock<(script: string) => Promise<unknown>>;
}

interface FakeBrowserWindow extends EventEmitter {
  id: number;
  destroyed: boolean;
  title: string;
  webContents: FakeWebContents;
  isDestroyed: () => boolean;
  setTitle: (title: string) => void;
  destroy: () => void;
  close: () => void;
  focus: () => void;
  loadURL: ReturnType<typeof vi.fn>;
}

const createdWindows: FakeBrowserWindow[] = [];
let nextWinId = 1;
let onLoadURLHook: ((win: FakeBrowserWindow, url: string) => void) | null = null;

class MockBrowserWindow extends EventEmitter {
  id = nextWinId++;
  destroyed = false;
  title = "";
  webContents: FakeWebContents;

  constructor(_opts?: unknown) {
    super();
    const wc = Object.assign(new EventEmitter(), {
      url: "about:blank",
      loading: false,
      getURL() {
        return wc.url;
      },
      isLoading() {
        return wc.loading;
      },
      stop() {
        wc.loading = false;
      },
      setWindowOpenHandler: vi.fn(),
      executeJavaScriptInIsolatedWorld: vi.fn(
        async (world: number, scripts: { code: string }[]): Promise<unknown> => {
          expect(world).toBe(1001);
          return wc.executeJavaScript(scripts[0]!.code);
        },
      ),
      executeJavaScript: vi.fn(async (script: string) => {
        if (script.includes("/d2l/api/versions/")) {
          return {
            status: 200,
            data: [{ ProductCode: "lp", LatestVersion: "1.45" }],
            isJson: true,
            redirectedToSso: false,
          };
        }
        if (script.includes("/users/whoami")) {
          return { status: 200, data: { Identifier: "1" }, isJson: true, redirectedToSso: false };
        }
        if (script.includes("hasSamlAutoPostForm")) {
          return {
            url: wc.url,
            hasSamlAutoPostForm: false,
            hasInteractiveLoginPrompt: false,
            isSsoButtonPresent: false,
            hasBannerLogoutMarker: false,
          };
        }
        return { status: 200, data: {}, isJson: true, redirectedToSso: false };
      }),
    });
    this.webContents = wc;
    createdWindows.push(this as unknown as FakeBrowserWindow);
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("closed");
  }

  close() {
    this.destroy();
  }

  focus() {}

  setTitle(title: string) {
    this.title = title;
  }

  loadURL = vi.fn(async (url: string) => {
    this.webContents.url = url;
    onLoadURLHook?.(this as unknown as FakeBrowserWindow, url);
  });
}

const mockSession = {
  on: vi.fn(),
  setUserAgent: vi.fn(),
  webRequest: { onBeforeSendHeaders: vi.fn() },
  setPermissionRequestHandler: vi.fn(),
  setPermissionCheckHandler: vi.fn(),
  cookies: {
    get: vi.fn(async (_filter?: unknown): Promise<unknown[]> => []),
    set: vi.fn(async (_details: unknown) => undefined),
    on: vi.fn(),
    remove: vi.fn(async () => undefined),
    flushStore: vi.fn(async () => undefined),
  },
  clearStorageData: vi.fn(async () => undefined),
  fetch: vi.fn(),
};

vi.mock("electron", () => ({
  app: {
    userAgentFallback:
      "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Electron/36.0.0 Safari/537.36",
  },
  BrowserWindow: MockBrowserWindow,
  session: {
    defaultSession: { setUserAgent: vi.fn() },
    fromPartition: vi.fn(() => mockSession),
  },
}));

const { createElectronBrightspaceBridge, signInWindowTitle } = await import("./browser-session.js");

beforeEach(() => {
  createdWindows.length = 0;
  nextWinId = 1;
  onLoadURLHook = null;
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createElectronBrightspaceBridge hidden window lifecycle", () => {
  it("destroys hidden sync window on abort and on load failure", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);

    // 1. Aborted mid-load
    const ac = new AbortController();
    onLoadURLHook = () => {
      queueMicrotask(() => ac.abort());
    };
    const res1 = await bridge.fetchJson("carleton", "/d2l/api/versions/", ac.signal);
    expect(res1.status).toBe(0);
    expect(createdWindows.length).toBeGreaterThanOrEqual(1);
    expect(createdWindows.every((w) => w.isDestroyed())).toBe(true);

    // 2. Main-frame did-fail-load
    createdWindows.length = 0;
    onLoadURLHook = (win, url) => {
      queueMicrotask(() => {
        win.webContents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", url, true);
      });
    };
    const res2 = await bridge.fetchJson("carleton", "/d2l/api/versions/");
    expect(res2.status).toBe(0);
    expect(createdWindows.length).toBeGreaterThanOrEqual(1);
    expect(createdWindows.every((w) => w.isDestroyed())).toBe(true);
  });

  it("refuses an SSO sign-out redirect in the hidden window before its request is sent", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    const prevented: string[] = [];
    onLoadURLHook = (win) => {
      queueMicrotask(() => {
        const url = "https://cufed.carleton.ca/adfs/ls/?wa=wsignout1.0";
        win.webContents.emit(
          "will-redirect",
          { preventDefault: () => prevented.push(url) },
          url,
          false,
          true,
        );
      });
    };
    const res = await bridge.fetchJson("carleton", "/d2l/api/versions/");
    expect(prevented.length).toBeGreaterThan(0);
    expect(res.status === 0 || res.redirectedToSso).toBe(true);
  });

  it("bounds every hidden-window API fetch with a timeout so a hung portal cannot stall sync", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    onLoadURLHook = (win) => queueMicrotask(() => win.webContents.emit("did-finish-load"));
    await bridge.fetchJson("carleton", "/d2l/api/versions/");
    const scripts = createdWindows.flatMap((w) =>
      w.webContents.executeJavaScript.mock.calls.map(([script]) => script),
    );
    const fetches = scripts.filter((script) => script.includes("await fetch("));
    expect(fetches.length).toBeGreaterThan(0);
    expect(createdWindows[0]?.webContents.executeJavaScriptInIsolatedWorld).toHaveBeenCalledWith(
      1001,
      [expect.objectContaining({ code: expect.stringContaining("location.origin !== expected") })],
    );
    for (const script of fetches) {
      expect(script).toContain('mode: "same-origin"');
      expect(script).toContain("new URL(r.url).origin !== expected");
    }
    for (const script of fetches) expect(script).toMatch(/signal: AbortSignal\.timeout\(\d+\)/);
    await bridge.endSync?.();
  });

  it("schedules idle teardown after beginSync so a forgotten endSync never leaks a hidden window", async () => {
    vi.useFakeTimers();
    const bridge = createElectronBrightspaceBridge(() => null);
    onLoadURLHook = (win) => {
      queueMicrotask(() => {
        win.webContents.emit("did-finish-load");
      });
    };

    await bridge.beginSync!("carleton");
    expect(createdWindows).toHaveLength(1);
    expect(createdWindows[0]!.isDestroyed()).toBe(false);

    // Advance past the safety idle teardown window; hidden window must self-destruct to 0 MB idle RAM.
    await vi.advanceTimersByTimeAsync(65_000);
    expect(createdWindows[0]!.isDestroyed()).toBe(true);
  });

  it("never orphans a newer sync window when a concurrent checkSession finishes after endSync", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    let resolveWhoami!: (v: unknown) => void;
    let firstWindow = true;

    onLoadURLHook = (win) => {
      if (firstWindow) {
        firstWindow = false;
        const origExec = win.webContents.executeJavaScript;
        let whoamiCalls = 0;
        win.webContents.executeJavaScript = vi.fn((script: string) => {
          if (script.includes("/users/whoami")) {
            whoamiCalls += 1;
            if (whoamiCalls === 2) {
              // Second whoami is inside checkSession's verifyAuthenticatedInWindow: pause here.
              return new Promise((r) => {
                resolveWhoami = r;
              });
            }
          }
          return origExec(script);
        });
      }
      queueMicrotask(() => {
        win.webContents.emit("did-finish-load");
      });
    };

    const checkPromise = bridge.checkSession("carleton");
    // Wait until checkSession is paused inside verifyAuthenticatedInWindow
    await vi.waitFor(() => expect(resolveWhoami).toBeDefined());

    // Meanwhile, endSync clears the first slot and a new beginSync creates a second window in a fresh slot.
    await bridge.endSync!();
    await bridge.beginSync!("carleton");
    expect(createdWindows).toHaveLength(2);
    const secondWin = createdWindows[1]!;
    expect(secondWin.isDestroyed()).toBe(false);

    // Now let the first checkSession finish; its finally must NOT delete the second slot from windowSlots.
    resolveWhoami({ status: 200, data: { Identifier: "1" }, isJson: true, redirectedToSso: false });
    await checkPromise;

    // A subsequent endSync MUST still find and destroy the second window!
    await bridge.endSync!();
    expect(secondWin.isDestroyed()).toBe(true);
  });
});

describe("portal fetch when the first attempt hits SSO", () => {
  const CAS_LAUNCH =
    "https://cas.torontomu.ca/login?service=https%3A%2F%2Fsis.torontomu.ca%2Fpsp%2Fcsprd%2FEMPLOYEE%2FSA%2Fs%2FWEBLIB_RYERSON.FUNCLIB_01.FieldFormula.IScript_LaunchPage";
  const COMPONENTS = "/psc/csprd/EMPLOYEE/SA/c/";
  const tmuPage = (component: string) => ({
    entryUrl: CAS_LAUNCH,
    expectedOrigin: "https://sis.torontomu.ca",
    path: `${COMPONENTS}SA_LEARNER_SERVICES.${component}.GBL`,
  });
  const navigations = () =>
    createdWindows.flatMap((w) => w.loadURL.mock.calls.map(([url]) => url as string));

  /** Follows `land` for each navigation, then answers the page inspection and the portal fetch. */
  const servePortal = (
    land: (url: string) => { url: string; login?: boolean },
    respond: () => { status: number; redirectedToSso: boolean },
  ) => {
    onLoadURLHook = (win, requested) => {
      const page = land(requested);
      win.webContents.url = page.url;
      win.webContents.executeJavaScript = vi.fn(async (script: string) =>
        script.includes("hasSamlAutoPostForm")
          ? {
              url: page.url,
              hasSamlAutoPostForm: false,
              hasInteractiveLoginPrompt: page.login ?? false,
              isSsoButtonPresent: false,
              hasBannerLogoutMarker: false,
            }
          : { ...respond(), html: "<html></html>", finalUrl: page.url },
      );
      queueMicrotask(() => win.webContents.emit("did-finish-load"));
    };
  };

  it("asks for TMU sign-in on every page when CAS is signed out, never the gateway's 404", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    let gatewayPending = false;
    servePortal(
      (url) => {
        if (new URL(url).hostname === "cas.torontomu.ca") return { url, login: true };
        if (gatewayPending) return { url };
        gatewayPending = true;
        return { url: "https://cas.torontomu.ca/login", login: true };
      },
      () => ({ status: 404, redirectedToSso: false }),
    );
    for (const component of ["SSS_STUDENT_CENTER", "SSR_SSENRL_LIST"]) {
      const res = await bridge.fetchPortalPage!("tmu", tmuPage(component));
      expect(res).toMatchObject({ status: 401, redirectedToSso: true });
    }
    expect(navigations()).toEqual([CAS_LAUNCH, CAS_LAUNCH]);
    await bridge.endSync?.();
  });

  it("signs in to TMU silently while the CAS session is valid", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    servePortal(
      () => ({
        url: `https://sis.torontomu.ca${COMPONENTS}NUI_FRAMEWORK.PT_LANDINGPAGE.GBL?Blackboard=true`,
      }),
      () => ({ status: 200, redirectedToSso: false }),
    );
    for (const component of ["SSS_STUDENT_CENTER", "SSR_SSENRL_LIST"]) {
      const res = await bridge.fetchPortalPage!("tmu", tmuPage(component));
      expect(res).toMatchObject({ status: 200, redirectedToSso: false });
    }
    expect(navigations()).toEqual([CAS_LAUNCH]);
    await bridge.endSync?.();
  });

  it("still retries Carleton's degree audit on the target page", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    const origin = "https://carleton.uachieve.com";
    const path = "/selfservice/audit/list.html";
    let fetches = 0;
    servePortal(
      (url) => ({ url }),
      () =>
        ++fetches === 1
          ? { status: 200, redirectedToSso: true }
          : { status: 200, redirectedToSso: false },
    );
    const res = await bridge.fetchPortalPage!("carleton", {
      entryUrl: `${origin}/dashboard`,
      expectedOrigin: origin,
      path,
    });
    expect(res).toMatchObject({ status: 200, redirectedToSso: false });
    expect(navigations()).toEqual([`${origin}/dashboard`, `${origin}${path}`]);
    await bridge.endSync?.();
  });

  it("reads Western's rendered exam table on the current schedule URL", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    const origin = "https://studentservices.uwo.ca";
    const path = "/secure/oneexperience/Examschedule/index.cfm";
    const html =
      '<h1 class="applicationTitle">Your December Exam Schedule</h1><table><tbody></tbody></table>';
    const rawFetch = vi.fn(() => ({ status: 500, redirectedToSso: false }));
    servePortal((url) => ({ url }), rawFetch);
    const serve = onLoadURLHook!;
    onLoadURLHook = (win, url) => {
      serve(win, url);
      const execute = win.webContents.executeJavaScript;
      win.webContents.executeJavaScript = vi.fn((script: string) =>
        script.includes('querySelectorAll("table")') ? Promise.resolve(html) : execute(script),
      );
    };
    const result = await bridge.fetchPortalPage!("western", {
      entryUrl: `${origin}${path}`,
      expectedOrigin: origin,
      path,
    });
    expect(result).toMatchObject({ status: 200, html });
    expect(rawFetch).not.toHaveBeenCalled();
    await bridge.endSync?.();
  });
});

describe("openSignInWindow load errors", () => {
  it("retries a reset SSO hop from a fresh sign-in, not the stale SAMLRequest URL, and suggests pausing a VPN", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    const staleSsoUrl =
      "https://cufed.carleton.ca/adfs/ls/?SAMLRequest=stale123&RelayState=%2fd2l%2fhome";
    onLoadURLHook = (win, url) => {
      if (url.startsWith("data:")) return;
      queueMicrotask(() => {
        win.webContents.emit("did-fail-load", {}, -101, "ERR_CONNECTION_RESET", staleSsoUrl, true);
      });
    };

    const signIn = bridge.openSignInWindow("carleton");
    const win = await vi.waitFor(() => {
      const w = createdWindows[0];
      expect(w?.webContents.url.startsWith("data:text/html")).toBe(true);
      return w!;
    });
    const html = decodeURIComponent(
      win.webContents.url.slice(win.webContents.url.indexOf(",") + 1),
    );

    expect(html).toContain(
      '<a class="btn" href="https://brightspace.carleton.ca/d2l/home">Try again</a>',
    );
    expect(html).not.toMatch(/href="[^"]*SAMLRequest/);
    expect(html).toContain("ERR_CONNECTION_RESET (-101)");
    expect(html).toContain(
      "https://cufed.carleton.ca/adfs/ls/?SAMLRequest=stale123&amp;RelayState=%2fd2l%2fhome",
    );
    expect(html).toMatch(/pause it or exclude Hayzen/);
    expect(html).toMatch(/personal VPN/);

    win.close();
    await signIn;
  });
});

describe("Western Student Center sign-in", () => {
  it("keeps the window open until a same-origin request confirms Student Center access", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    const signIn = bridge.openSignInWindow("western", "banner_sis");
    const win = await vi.waitFor(() => {
      expect(createdWindows[0]?.loadURL).toHaveBeenCalled();
      return createdWindows[0]!;
    });
    const componentUrl = win.webContents.getURL();
    const holdsHeading = '<span id="PANEL_TITLElbl">Holds</span>';
    let finishProbe!: (heading: string) => void;
    const pendingProof = new Promise<string>((resolve) => {
      finishProbe = resolve;
    });
    win.webContents.executeJavaScript
      .mockResolvedValueOnce("")
      .mockReturnValueOnce(pendingProof)
      .mockResolvedValueOnce(holdsHeading);

    win.webContents.emit("did-finish-load");
    await vi.waitFor(() => expect(win.webContents.executeJavaScript).toHaveBeenCalledTimes(1));
    expect(win.webContents.executeJavaScript).toHaveBeenCalledWith(
      expect.stringContaining("SCC_TASKS_FL.SCC_TASK_HOLDS_FL.GBL"),
    );
    expect(win.isDestroyed()).toBe(false);

    win.webContents.emit("did-finish-load");
    await vi.waitFor(() => expect(win.webContents.executeJavaScript).toHaveBeenCalledTimes(2));
    win.webContents.url = "https://example.duosecurity.com/frame";
    win.webContents.emit("did-finish-load");
    finishProbe(holdsHeading);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(win.isDestroyed()).toBe(false);

    win.webContents.url = componentUrl;
    win.webContents.emit("did-finish-load");
    await vi.waitFor(() => expect(win.isDestroyed()).toBe(true));
    await signIn;
  });
});

describe("My UCalgary sign-in", () => {
  afterEach(() => {
    mockSession.cookies.get.mockImplementation(async () => []);
  });

  it.each(["banner_sis", "uachieve_audit"] as const)(
    "starts %s at Microsoft MFA without stale PeopleSoft cookies, and closes on the portal",
    async (platform) => {
      const mfa = "https://csprd.my.ucalgary.ca/psp/csprd/?cmd=login&languageCd=ENG&MFA=yes";
      const jar = ["UCLogEnv", "ucSamlLogin", "PS_TOKEN", "OtherCookie"].map((name) => ({
        name,
        value: "synthetic",
        domain: ".my.ucalgary.ca",
        path: "/",
      }));
      mockSession.cookies.get.mockImplementation(async (filter?: unknown) =>
        (filter as { domain?: string } | undefined)?.domain === "my.ucalgary.ca" ? jar : [],
      );
      mockSession.cookies.remove.mockClear();

      const signIn = createElectronBrightspaceBridge(() => null).openSignInWindow(
        "ucalgary",
        platform,
      );
      const win = await vi.waitFor(() => {
        expect(createdWindows[0]?.loadURL).toHaveBeenCalledWith(mfa);
        return createdWindows[0]!;
      });
      expect(mockSession.cookies.remove.mock.calls).toEqual([
        ["https://my.ucalgary.ca/", "UCLogEnv"],
        ["https://my.ucalgary.ca/", "ucSamlLogin"],
        ["https://my.ucalgary.ca/", "PS_TOKEN"],
      ]);

      win.webContents.executeJavaScript.mockResolvedValue("<body>Student Centre</body>");
      win.webContents.emit("did-finish-load");
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(win.isDestroyed()).toBe(false);

      win.webContents.url = "https://csprd.my.ucalgary.ca/psp/csprd/EMPLOYEE/SA/h/?tab=DEFAULT";
      win.webContents.emit("did-finish-load");
      await vi.waitFor(() => expect(win.isDestroyed()).toBe(true));
      await signIn;
    },
  );
});

describe("Western Exam Schedule sign-in", () => {
  it("verifies the schedule after a One Experience landing page instead of waiting for an exact URL", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    const signIn = bridge.openSignInWindow("western", "western_exams");
    const win = await vi.waitFor(() => {
      expect(createdWindows[0]?.loadURL).toHaveBeenCalled();
      return createdWindows[0]!;
    });
    win.webContents.executeJavaScript
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(
        '<h1 class="applicationTitle">Your <u>December</u> Exam Schedule</h1>',
      );

    win.webContents.url = "https://studentservices.uwo.ca/secure/oneexperience/login.cfm";
    win.webContents.emit("did-finish-load");
    await vi.waitFor(() => expect(win.webContents.executeJavaScript).toHaveBeenCalledTimes(1));
    expect(win.isDestroyed()).toBe(false);

    win.webContents.url = "https://studentservices.uwo.ca/secure/oneexperience/index.cfm";
    win.webContents.emit("did-finish-load");
    await vi.waitFor(() => expect(win.isDestroyed()).toBe(true));
    expect(win.webContents.executeJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining("/secure/oneexperience/Examschedule/index.cfm"),
    );
    await signIn;
  });

  it("closes on the displayed schedule after a login page navigated away mid-check", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    const signIn = bridge.openSignInWindow("western", "western_exams");
    const win = await vi.waitFor(() => {
      expect(createdWindows[0]?.loadURL).toHaveBeenCalled();
      return createdWindows[0]!;
    });
    const scheduleUrl = win.webContents.getURL();
    const heading = '<h1 class="applicationTitle">Your December Exam Schedule</h1>';
    const fetchPage = vi.fn();
    win.webContents.executeJavaScript
      // Electron leaves the script pending forever when its page navigates away.
      .mockReturnValueOnce(new Promise(() => {}))
      .mockImplementationOnce((script) =>
        Promise.resolve(
          runInNewContext(script, {
            URL,
            location: new URL(scheduleUrl),
            document: {
              querySelector: (selector: string) =>
                selector === "h1.applicationTitle" ? { outerHTML: heading } : null,
            },
            fetch: fetchPage,
          }),
        ),
      );

    win.webContents.url = "https://studentservices.uwo.ca/secure/oneexperience/login.cfm";
    win.webContents.emit("did-finish-load");
    await vi.waitFor(() => expect(win.webContents.executeJavaScript).toHaveBeenCalledTimes(1));

    win.webContents.url = scheduleUrl;
    win.webContents.emit("did-navigate", {}, scheduleUrl);
    win.webContents.emit("did-finish-load");
    await vi.waitFor(() => expect(win.isDestroyed()).toBe(true));
    expect(fetchPage).not.toHaveBeenCalled();
    await signIn;
  });
});

describe("sign-in window title", () => {
  const base = "Sign in to Carleton — Hayzen";

  it("names the site the page is on, in ASCII", () => {
    expect(
      signInWindowTitle(
        base,
        "https://login.microsoftonline.com/common/oauth2/authorize?client_id=x",
      ),
    ).toBe(`login.microsoftonline.com · ${base}`);
    expect(signInWindowTitle(base, "https://brightspace.carleton.ca:443/d2l/home")).toBe(
      `brightspace.carleton.ca · ${base}`,
    );
    // A Cyrillic look-alike of "carleton.ca" shows up as punycode, not as the real name.
    expect(signInWindowTitle(base, "https://c\u0430rleton.ca/login")).toBe(
      `xn--crleton-2fg.ca · ${base}`,
    );
  });

  it("flags plain http and marks non-web pages unverified", () => {
    expect(signInWindowTitle(base, "http://login.example.edu/")).toBe(
      `Not secure: login.example.edu · ${base}`,
    );
    for (const url of ["about:blank", "data:text/html,hello", "blob:https://example.org/id", ""]) {
      expect(signInWindowTitle(base, url)).toBe("Unverified page · " + base);
    }
  });

  it("follows each navigation, ignores the page's own title, and covers SSO popups", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    const signIn = bridge.openSignInWindow("carleton");
    const win = await vi.waitFor(() => {
      expect(createdWindows[0]?.loadURL).toHaveBeenCalled();
      return createdWindows[0]!;
    });

    win.webContents.url = "https://cufed.carleton.ca/adfs/ls/?SAMLRequest=abc";
    win.webContents.emit("did-navigate", {}, win.webContents.url);
    expect(win.title).toBe(`cufed.carleton.ca · ${base}`);

    const check = mockSession.setPermissionCheckHandler.mock.calls.at(-1)![0];
    expect(check(win.webContents, "storage-access", win.webContents.url, {})).toBe(true);
    expect(check(win.webContents, "storage-access", "https://example.org", {})).toBe(false);
    expect(
      check(win.webContents, "storage-access", win.webContents.url, {
        embeddingOrigin: "https://example.org",
      }),
    ).toBe(false);
    expect(
      check(new MockBrowserWindow().webContents, "storage-access", win.webContents.url, {}),
    ).toBe(false);

    // The page asks to rename the window: refused, and the site name stays.
    const titleEvent = { preventDefault: vi.fn() };
    win.emit("page-title-updated", titleEvent, "Carleton University: Sign in", true);
    expect(titleEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(win.title).toBe(`cufed.carleton.ca · ${base}`);

    win.webContents.url = "https://login.example.net/phish";
    win.webContents.emit("did-navigate", {}, win.webContents.url);
    expect(win.title).toBe(`login.example.net · ${base}`);

    const popup = new MockBrowserWindow() as unknown as FakeBrowserWindow;
    popup.webContents.url = "https://api-1234.duosecurity.com/frame/prompt";
    win.webContents.emit("did-create-window", popup, {});
    expect(popup.title).toBe(`api-1234.duosecurity.com · ${base}`);

    // A popup's own popup is covered too, and gets the same window-open policy.
    expect(popup.webContents.setWindowOpenHandler).toHaveBeenCalled();
    const nested = new MockBrowserWindow() as unknown as FakeBrowserWindow;
    nested.webContents.url = "https://login.example.net/fake-duo";
    popup.webContents.emit("did-create-window", nested, {});
    expect(nested.title).toBe(`login.example.net · ${base}`);

    win.close();
    await signIn;
  });
});

describe("session cookie vault", () => {
  const saved = {
    name: "d2lSessionVal",
    value: "abc",
    domain: "brightspace.carleton.ca",
    hostOnly: true,
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "lax" as const,
  };

  afterEach(() => {
    mockSession.cookies.get.mockImplementation(async () => []);
    mockSession.cookies.set.mockImplementation(async () => undefined);
    mockSession.cookies.on.mockReset();
    mockSession.clearStorageData.mockImplementation(async () => undefined);
  });

  it("restores saved session cookies before the first session check reads the jar", async () => {
    const jar: unknown[] = [];
    mockSession.cookies.set.mockImplementation(async (details) => {
      await new Promise((r) => setTimeout(r, 5));
      const d = details as { name: string; value: string };
      jar.push({ ...saved, name: d.name, value: d.value });
    });
    mockSession.cookies.get.mockImplementation(async () => jar);
    const vault = { load: vi.fn(() => [saved]), save: vi.fn(), clear: vi.fn() };

    const bridge = createElectronBrightspaceBridge(() => null, vault);
    expect(await bridge.hasSessionCookies!("carleton")).toBe(true);
    expect(vault.load).toHaveBeenCalledWith("carleton");
  });

  it("saves expiry-less cookies a second after they change, and ignores persistent ones", async () => {
    vi.useFakeTimers();
    const vault = { load: vi.fn(() => []), save: vi.fn(), clear: vi.fn() };
    mockSession.cookies.get.mockImplementation(async () => [{ ...saved, session: true }]);
    const bridge = createElectronBrightspaceBridge(() => null, vault);
    await bridge.hasSessionCookies!("carleton");
    const onChanged = mockSession.cookies.on.mock.calls[0]![1] as (
      e: unknown,
      c: { expirationDate?: number },
    ) => void;

    onChanged({}, { expirationDate: 2_000_000_000 });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vault.save).not.toHaveBeenCalled();

    onChanged({}, {});
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vault.save).toHaveBeenCalledWith("carleton", [saved]);
  });

  it("wipes the saved session on disconnect", async () => {
    const vault = { load: vi.fn(() => []), save: vi.fn(), clear: vi.fn() };
    const bridge = createElectronBrightspaceBridge(() => null, vault);
    await bridge.clearSession("carleton");
    expect(mockSession.clearStorageData).toHaveBeenCalled();
    expect(vault.clear).toHaveBeenCalledWith("carleton");
  });

  it("cancels a pending debounced save and ignores removal events during clearSession", async () => {
    vi.useFakeTimers();
    const vault = { load: vi.fn(() => []), save: vi.fn(), clear: vi.fn() };
    mockSession.cookies.get.mockImplementation(async () => [{ ...saved, session: true }]);
    const bridge = createElectronBrightspaceBridge(() => null, vault);
    await bridge.hasSessionCookies!("carleton");
    const onChanged = mockSession.cookies.on.mock.calls[0]![1] as (
      e: unknown,
      c: { expirationDate?: number },
    ) => void;

    // A session cookie changed just before sign-out, arming the 1s debounce timer.
    onChanged({}, {});
    // Chromium also emits cookie-changed removal events while clearStorageData runs.
    mockSession.clearStorageData.mockImplementation(async () => {
      onChanged({}, {});
    });

    await bridge.clearSession("carleton");
    await vi.advanceTimersByTimeAsync(2_000);

    expect(vault.clear).toHaveBeenCalledWith("carleton");
    expect(vault.save).not.toHaveBeenCalled();
  });

  it("never lets an in-flight save resurrect cookies after clearSession", async () => {
    vi.useFakeTimers();
    const vault = { load: vi.fn(() => []), save: vi.fn(), clear: vi.fn() };
    let resolveCookiesGet!: (cookies: unknown[]) => void;
    const bridge = createElectronBrightspaceBridge(() => null, vault);
    await bridge.hasSessionCookies!("carleton");
    const onChanged = mockSession.cookies.on.mock.calls[0]![1] as (
      e: unknown,
      c: { expirationDate?: number },
    ) => void;

    // Next cookies.get() (inside the debounced save) hangs until after clearSession completes.
    mockSession.cookies.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCookiesGet = resolve;
        }),
    );

    onChanged({}, {});
    await vi.advanceTimersByTimeAsync(1_000);
    expect(resolveCookiesGet).toBeDefined();

    await bridge.clearSession("carleton");
    expect(vault.clear).toHaveBeenCalledWith("carleton");

    // Pre-clear cookies finally arrive from Chromium: must NOT overwrite the cleared vault.
    resolveCookiesGet([{ ...saved, session: true }]);
    await Promise.resolve();
    await Promise.resolve();

    expect(vault.save).not.toHaveBeenCalled();
  });

  it("never lets an older slow save overwrite a newer save", async () => {
    vi.useFakeTimers();
    const vault = { load: vi.fn(() => []), save: vi.fn(), clear: vi.fn() };
    const bridge = createElectronBrightspaceBridge(() => null, vault);
    await bridge.hasSessionCookies!("carleton");
    const onChanged = mockSession.cookies.on.mock.calls[0]![1] as (
      e: unknown,
      c: { expirationDate?: number },
    ) => void;

    let resolveFirst!: (cookies: unknown[]) => void;
    let resolveSecond!: (cookies: unknown[]) => void;
    mockSession.cookies.get
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolveFirst = r;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolveSecond = r;
          }),
      );

    onChanged({}, {});
    await vi.advanceTimersByTimeAsync(1_000);
    onChanged({}, {});
    await vi.advanceTimersByTimeAsync(1_000);

    const fresh = { ...saved, value: "fresh-token" };
    resolveSecond([{ ...fresh, session: true }]);
    await Promise.resolve();
    resolveFirst([{ ...saved, value: "stale-token", session: true }]);
    await Promise.resolve();
    await Promise.resolve();

    expect(vault.save).toHaveBeenCalledTimes(1);
    expect(vault.save).toHaveBeenLastCalledWith("carleton", [fresh]);
  });

  it.each([
    ["utoronto", "https://idpz.utorauth.utoronto.ca/", "_shibsession_abc"],
    ["concordia", "https://login.microsoftonline.com/", "ESTSAUTH"],
  ] as const)(
    "recognizes a live SSO IdP cookie for %s when the LMS session cookie has expired",
    async (universityId, idpUrl, cookieName) => {
      mockSession.cookies.get.mockImplementation(async (filter?: unknown) => {
        const url = (filter as { url?: string } | undefined)?.url;
        if (url === idpUrl) return [{ name: cookieName, value: "live-idp" }];
        return [];
      });
      const bridge = createElectronBrightspaceBridge(() => null);
      expect(await bridge.hasSessionCookies!(universityId)).toBe(true);

      mockSession.cookies.get.mockImplementation(async () => []);
      expect(await bridge.hasSessionCookies!(universityId)).toBe(false);
    },
  );
});
