import { describe, expect, it } from "vitest";
import {
  isPhoneDevice,
  pickActiveSettingsSection,
  providerModelSubtitle,
  qrStep,
} from "./settings";

const SECTIONS = [
  { id: "appearance", top: 100 },
  { id: "notifications", top: 700 },
  { id: "university", top: 1300 },
  { id: "ai", top: 1900 },
  { id: "devices", top: 2600 },
  { id: "data", top: 3200 },
];

describe("pickActiveSettingsSection", () => {
  it("picks the first section at the top of the scroller", () => {
    expect(
      pickActiveSettingsSection(
        SECTIONS,
        { top: 48, scrollTop: 0, clientHeight: 700, scrollHeight: 3800 },
        72,
      ),
    ).toBe("appearance");
  });

  it("picks the last section that has crossed below the sticky nav", () => {
    const scrolled = SECTIONS.map((s) => ({ id: s.id, top: s.top - 1250 }));
    expect(
      pickActiveSettingsSection(
        scrolled,
        { top: 48, scrollTop: 1250, clientHeight: 700, scrollHeight: 3800 },
        72,
      ),
    ).toBe("university");
  });

  it("selects the final section when scrolled to the bottom even if it is short", () => {
    const nearBottom = SECTIONS.map((s) => ({ id: s.id, top: s.top - 3100 }));
    expect(
      pickActiveSettingsSection(
        nearBottom,
        { top: 48, scrollTop: 3100, clientHeight: 700, scrollHeight: 3800 },
        72,
      ),
    ).toBe("data");
  });

  it("returns null when no sections are present", () => {
    expect(
      pickActiveSettingsSection(
        [],
        { top: 48, scrollTop: 200, clientHeight: 700, scrollHeight: 3800 },
        72,
      ),
    ).toBeNull();
  });
});

describe("providerModelSubtitle", () => {
  it("omits the redundant Default model subtitle and blank values", () => {
    expect(providerModelSubtitle("default")).toBeNull();
    expect(providerModelSubtitle("  ")).toBeNull();
  });

  it("shows the friendly name for explicit model IDs and aliases", () => {
    expect(providerModelSubtitle("claude-sonnet-4-6")).toBe("Claude Sonnet 4.6");
    expect(providerModelSubtitle("opus")).toBe("Claude Opus");
  });
});

describe("isPhoneDevice", () => {
  it("identifies phones vs tablets across platforms", () => {
    expect(isPhoneDevice({ platform: "ios", deviceName: "iPhone" })).toBe(true);
    expect(isPhoneDevice({ platform: "android", deviceName: "Android phone" })).toBe(true);
    expect(isPhoneDevice({ platform: "web", deviceName: "Phone" })).toBe(true);
    expect(isPhoneDevice({ platform: "ipados", deviceName: "iPad" })).toBe(false);
    expect(isPhoneDevice({ platform: "android", deviceName: "Android tablet" })).toBe(false);
    expect(isPhoneDevice({ platform: "web", deviceName: "Tablet" })).toBe(false);
  });
});

describe("qrStep", () => {
  const ready = {
    available: true,
    loggedIn: true,
    dnsName: "computer.synthetic.ts.net",
    tailscaleIp: "100.64.12.1",
    certReady: true,
    saved: false,
    outdated: false,
    active: false,
    externalTls: false,
  };
  const saved = { ...ready, saved: true, active: true };
  const silent = { ...saved, loggedIn: false, dnsName: null, tailscaleIp: null };

  it("asks before a certificate makes a name public", () => {
    expect(qrStep(ready, false, false)).toBe("ask");
    expect(qrStep(ready, false, true)).toBe("ask");
    expect(qrStep({ ...saved, outdated: true }, false, true)).toBe("ask");
    expect(qrStep(silent, false, true)).toBe("ask");
    expect(qrStep(ready, true, false)).toBe("tailscale");
    expect(qrStep({ ...saved, outdated: true }, true, true)).toBe("tailscale");
  });

  it("shows a code right away when HTTPS is on, and sets it up again when it isn't", () => {
    expect(qrStep(saved, false, true)).toBeNull();
    // The daily check can stop HTTPS after Settings last looked, so go by the fresh answer.
    expect(qrStep({ ...saved, active: false }, false, true)).toBe("tailscale");
  });

  it("keeps your own certificate and Wi-Fi away from Tailscale", () => {
    const own = { ...silent, saved: false, externalTls: true };
    expect(qrStep(own, false, false)).toBe("lan");
    expect(qrStep(own, false, true)).toBeNull();
    expect(qrStep("wifi", true, false)).toBe("lan");
    expect(qrStep("wifi", true, true)).toBeNull();
  });
});
