import type {
  AiProviderId,
  ChatGptAuthStatus,
  ClockTime,
  ConnectionProvider,
  McpStatus,
  NotificationPrefs,
  ProviderConfig,
  UniversityId,
} from "@hayzen/contracts";
import { getUniversity, isBrightspaceLms } from "@hayzen/core";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  KeyRound,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  Plug,
  QrCode as QrCodeIcon,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Star,
  Sun,
  Tablet,
  Trash2,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AuditNoticeControl } from "~/components/AuditNotice";
import { PageHeader } from "~/components/bits";
import { CampusExportPreview } from "~/components/CampusExportPreview";
import { CapabilityChips, useUniversities } from "~/components/ConnectSheet";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { Privacy } from "~/components/Privacy";
import { Switch } from "~/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import {
  awaitsNotice,
  CONNECTION_WORD,
  connectionOf,
  platformName,
  visibleProviders,
  stateDot,
} from "~/lib/connections";
import { clockLabel, cx, relativeTime } from "~/lib/format";
import {
  CLASS_LEAD_OPTIONS,
  clockOptionsWith,
  DEADLINE_LEAD_OPTIONS,
  DEFAULT_NOTIFICATION_PREFS,
  HOUR_CLOCK_OPTIONS,
  MAX_DEADLINE_LEADS,
  SUMMARY_CLOCK_OPTIONS,
  toggleDeadlineLead,
} from "~/lib/notifications";
import { ACTION_LABEL, primaryUpdateAction, updateStatusLine } from "~/lib/updates";
import { useDesktopUpdate } from "~/lib/useDesktopUpdate";
import { errorMessage } from "~/rpc/client";
import { downloadText } from "~/lib/download";
import { THEME_PRESETS, type ThemeSwatch } from "~/lib/themes";
import { ThemeGallery } from "~/components/ThemeGallery";
import { QrCode } from "~/components/QrCode";
import { ProviderLogo } from "~/components/ProviderLogo";
import { catalogModelName, modelFullName } from "~/components/chat/modelName";
import { isReady, modelCostNote, useProviderList } from "~/components/chat/providers";
import { providerList } from "~/components/chat/providerList";
import { useThemeGallery } from "~/lib/useThemeGallery";
import {
  themePreference,
  useHayzen,
  useNow,
  useSyncProgress,
  useUi,
  type ThemePreference,
} from "~/state/store";

const SECTIONS = [
  ["appearance", "Appearance"],
  ["notifications", "Notifications"],
  ["university", "University"],
  ["ai", "AI providers"],
  ["devices", "iPad & Mobile"],
  ["mcp", "Local MCP"],
  ["privacy", "Privacy"],
  ["data", "Data"],
  ["updates", "Updates"],
] as const;

/** Only the desktop app updates itself; the browser preview has nothing to show here. */
const HAS_UPDATER = typeof window !== "undefined" && Boolean(window.hayzen?.getUpdateState);

// Adapted from t3code apps/web/src/components/settings/{SettingsGroup,settingsLayout}.tsx (MIT).
function SettingsSection(props: {
  readonly id: string;
  readonly title: string;
  readonly note?: string;
  readonly children: ReactNode;
}) {
  return (
    <section id={props.id} className="scroll-mt-16 space-y-2.5 py-5 first-of-type:pt-2">
      <div className="px-1">
        <h2 className="text-base font-semibold text-foreground">{props.title}</h2>
        {props.note && <p className="mt-0.5 text-xs text-muted-foreground">{props.note}</p>}
      </div>
      <div className="min-w-0 space-y-3">{props.children}</div>
    </section>
  );
}

function SettingsGroup(props: {
  readonly divided?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cx(
        "relative overflow-hidden rounded-xl border border-border/60 bg-card/40 text-foreground shadow-xs/5",
        props.divided !== false && "*:not-first:border-t *:not-first:border-border/50",
        props.className,
      )}
    >
      {props.children}
    </div>
  );
}

function SettingsRow(props: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly control?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="px-4 py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="min-w-0 flex-1 space-y-0.5">
          <h3 className="text-sm font-medium text-foreground">{props.title}</h3>
          {props.description && (
            <div className="max-w-2xl text-xs leading-normal text-muted-foreground">
              {props.description}
            </div>
          )}
        </div>
        {props.control && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
            {props.control}
          </div>
        )}
      </div>
      {props.children}
    </div>
  );
}

function FieldBlock(props: {
  readonly label: string;
  readonly hint?: string;
  readonly children: ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="block text-xs font-medium text-foreground">{props.label}</span>
      {props.children}
      {props.hint && (
        <span className="block text-[0.7rem] text-muted-foreground">{props.hint}</span>
      )}
    </label>
  );
}

// ── Appearance ───────────────────────────────────────────────────────────────
// Modelled on t3code's Settings → Appearance: a palette, light/dark/system, contrast and text size.
const MODES: ReadonlyArray<{
  readonly value: ThemePreference;
  readonly label: string;
  readonly icon: ReactNode;
}> = [
  { value: "light", label: "Light", icon: <Sun /> },
  { value: "dark", label: "Dark", icon: <Moon /> },
  { value: "system", label: "System", icon: <Monitor /> },
];

/** A segmented single-choice control (t3code's ToggleGroup) that never ends up with nothing selected. */
function Segmented<T extends string>(props: {
  readonly label: string;
  readonly value: T | undefined;
  readonly options: ReadonlyArray<{
    readonly value: T;
    readonly label: string;
    readonly icon?: ReactNode;
  }>;
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
}) {
  return (
    <ToggleGroup
      aria-label={props.label}
      value={props.value ? [props.value] : []}
      disabled={props.disabled}
      onValueChange={(next: unknown[]) => {
        const v = next.find((x) => x !== props.value) as T | undefined;
        if (v) props.onChange(v);
      }}
    >
      {props.options.map((o) => (
        <ToggleGroupItem
          key={o.value}
          value={o.value}
          aria-label={o.label}
          className="gap-1.5 px-2.5 text-xs [&_svg]:size-3.5"
        >
          {o.icon}
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function ThemePreview({ swatch }: { readonly swatch: ThemeSwatch }) {
  return (
    <div className="flex h-16 gap-1.5 p-2" style={{ background: swatch.canvas }}>
      <span
        className="flex w-6 flex-col gap-1 rounded-sm p-1"
        style={{ background: `color-mix(in oklab, ${swatch.ink} 5%, ${swatch.canvas})` }}
      >
        <span className="h-1 rounded-full" style={{ background: swatch.accent }} />
        <span className="h-1 rounded-full opacity-30" style={{ background: swatch.ink }} />
        <span className="h-1 rounded-full opacity-30" style={{ background: swatch.ink }} />
      </span>
      <span
        className="flex flex-1 flex-col justify-between rounded-sm p-1.5"
        style={{
          background: swatch.card,
          boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${swatch.ink} 12%, transparent)`,
        }}
      >
        <span className="h-1.5 w-2/3 rounded-full opacity-80" style={{ background: swatch.ink }} />
        <span className="h-1 w-1/2 rounded-full opacity-30" style={{ background: swatch.ink }} />
        <span className="h-2.5 w-8 self-end rounded-[3px]" style={{ background: swatch.accent }} />
      </span>
    </div>
  );
}

/** When the theme in use only comes in one appearance, the Mode row says so. */
function activePackModes(settings: ReturnType<typeof useHayzen>["settings"]): string | null {
  const pack = settings?.themePackId
    ? settings.installedThemes.find((p) => p.id === settings.themePackId)
    : undefined;
  if (!pack || (pack.light && pack.dark)) return null;
  return `${pack.name} only comes in ${pack.dark ? "dark" : "light"}. Your choice here returns with any other theme.`;
}

function Appearance({ onError }: { readonly onError: (m: string | null) => void }) {
  const { settings, updateSettings } = useHayzen();
  const mode = themePreference(settings?.theme);
  const patch = (p: Parameters<typeof updateSettings>[0]) => {
    onError(null);
    updateSettings(p).catch((e) => onError(errorMessage(e)));
  };
  const themeId = settings?.themeId ?? "hayzen";
  const { pickStockPalette } = useThemeGallery();
  // Stock previews show the student's own preference, even while a one-mode theme pack forces the other.
  const preferred: "light" | "dark" =
    mode === "system"
      ? window.matchMedia?.("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark"
      : mode;
  const packInUse = Boolean(settings?.themePackId);

  return (
    <>
      <div
        role="radiogroup"
        aria-label="Palette"
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
      >
        {THEME_PRESETS.map((t) => {
          const active = !packInUse && themeId === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={!settings}
              onClick={() => {
                onError(null);
                pickStockPalette(t.id).catch((e) => onError(errorMessage(e)));
              }}
              className={cx(
                "cursor-pointer overflow-hidden rounded-xl border bg-card/50 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "border-primary ring-1 ring-primary"
                  : "border-border/60 hover:border-border",
              )}
            >
              <ThemePreview swatch={preferred === "dark" ? t.dark : t.light} />
              <div className="flex items-center gap-1.5 border-t border-border/50 px-2.5 py-1.5 text-xs font-medium text-foreground">
                <span
                  aria-hidden
                  className="size-2.5 rounded-full"
                  style={{ background: (preferred === "dark" ? t.dark : t.light).accent }}
                />
                {t.label}
                {active && <Check className="ml-auto size-3.5 text-primary" />}
              </div>
            </button>
          );
        })}
      </div>

      <SettingsGroup>
        <SettingsRow
          title="Mode"
          description={
            activePackModes(settings) ??
            "System follows your computer's light or dark setting as it changes."
          }
          control={
            <Segmented
              label="Mode"
              value={settings ? mode : undefined}
              options={MODES}
              disabled={!settings}
              onChange={(v) => patch({ theme: v })}
            />
          }
        />
        <SettingsRow
          title="Contrast"
          description="Darker text and firmer borders, for bright rooms or tired eyes."
          control={
            <Segmented
              label="Contrast"
              value={settings?.contrast}
              disabled={!settings}
              options={[
                { value: "standard", label: "Standard" },
                { value: "more", label: "More" },
              ]}
              onChange={(v) => patch({ contrast: v })}
            />
          }
        />
        <SettingsRow
          title="Text size"
          description="Scales the whole interface, not just the text."
          control={
            <Segmented
              label="Text size"
              value={settings?.textSize}
              disabled={!settings}
              options={[
                { value: "small", label: "Small" },
                { value: "default", label: "Default" },
                { value: "large", label: "Large" },
              ]}
              onChange={(v) => patch({ textSize: v })}
            />
          }
        />
        <SettingsRow
          title="Clock"
          description="How class, exam and due times are written."
          control={
            <Segmented
              label="Clock"
              value={settings?.clock}
              disabled={!settings}
              options={[
                { value: "12h", label: "2:30 PM" },
                { value: "24h", label: "14:30" },
              ]}
              onChange={(v) => patch({ clock: v })}
            />
          }
        />
        <SettingsRow
          title="Calm mode"
          description="Turns off animations and shimmer across the app, and a theme's textures and effects."
          control={
            <Switch
              aria-label="Calm mode"
              checked={settings?.calmMode ?? false}
              disabled={!settings}
              onCheckedChange={(v) => patch({ calmMode: v })}
            />
          }
        />
      </SettingsGroup>

      <ThemeGallery preferred={preferred} onError={onError} />
    </>
  );
}

// ── Notifications ────────────────────────────────────────────────────────────
function Notifications({ onError }: { readonly onError: (m: string | null) => void }) {
  const { settings, updateSettings, transport, mode } = useHayzen();
  const [testing, setTesting] = useState(false);
  const [testSent, setTestSent] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const sentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (sentTimer.current) clearTimeout(sentTimer.current);
    },
    [],
  );

  const on = settings?.reminders ?? false;
  const prefs: NotificationPrefs = settings?.notifications ?? DEFAULT_NOTIFICATION_PREFS;

  const patchSettings = (p: Parameters<typeof updateSettings>[0]) => {
    onError(null);
    setLocalError(null);
    updateSettings(p).catch((e) => onError(errorMessage(e)));
  };

  const patchPrefs = (sub: Partial<NotificationPrefs>) => {
    patchSettings({ notifications: { ...prefs, ...sub } });
  };

  const sendTest = async () => {
    setTesting(true);
    setLocalError(null);
    onError(null);
    try {
      const res = await transport.call("notifications.test");
      if (res.shown) {
        setTestSent(true);
        if (sentTimer.current) clearTimeout(sentTimer.current);
        sentTimer.current = setTimeout(() => setTestSent(false), 2400);
      } else {
        setLocalError(
          "Your system didn't show the notification. Check that notifications are allowed for Hayzen in your OS settings.",
        );
      }
    } catch (e) {
      setLocalError(errorMessage(e));
    } finally {
      setTesting(false);
    }
  };

  const classLeadOptions = CLASS_LEAD_OPTIONS.includes(prefs.classLeadMin)
    ? CLASS_LEAD_OPTIONS
    : [...CLASS_LEAD_OPTIONS, prefs.classLeadMin].sort((a, b) => a - b);
  const summaryClockOptions = clockOptionsWith(SUMMARY_CLOCK_OPTIONS, prefs.summaryTime);
  const quietStartOptions = clockOptionsWith(HOUR_CLOCK_OPTIONS, prefs.quietStart);
  const quietEndOptions = clockOptionsWith(HOUR_CLOCK_OPTIONS, prefs.quietEnd);
  const atLeadLimit = prefs.deadlineLeads.length >= MAX_DEADLINE_LEADS;

  return (
    <div className="space-y-2.5">
      <SettingsGroup>
        <SettingsRow
          title="Desktop notifications"
          description="Native OS alerts while Hayzen is open. Computed locally on this computer; demo data never notifies."
          control={
            <>
              {on && mode === "live" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={testing}
                  onClick={() => void sendTest()}
                >
                  {testSent ? <Check className="text-success" /> : <Bell />}
                  {testSent ? "Sent" : testing ? "Sending…" : "Send test"}
                </Button>
              )}
              <Switch
                aria-label="Desktop notifications"
                checked={on}
                disabled={!settings}
                onCheckedChange={(v) => patchSettings({ reminders: v })}
              />
            </>
          }
        />
      </SettingsGroup>

      {localError && (
        <Alert variant="error">
          <AlertCircle />
          <AlertDescription>{localError}</AlertDescription>
        </Alert>
      )}

      {on && (
        <>
          <SettingsGroup>
            <SettingsRow
              title="Deadlines"
              description={`Unsubmitted assessments and your dated tasks. Date-only work reminds at ${clockLabel("09:00")}.`}
              control={
                <Switch
                  aria-label="Deadline reminders"
                  checked={prefs.deadlines}
                  disabled={!settings}
                  onCheckedChange={(v) => patchPrefs({ deadlines: v })}
                />
              }
            >
              {prefs.deadlines && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs text-muted-foreground">Remind before:</span>
                  {DEADLINE_LEAD_OPTIONS.map((opt) => {
                    const active = prefs.deadlineLeads.includes(opt.minutes);
                    const disabled = !settings || (!active && atLeadLimit);
                    return (
                      <button
                        key={opt.minutes}
                        type="button"
                        aria-pressed={active}
                        disabled={disabled}
                        onClick={() =>
                          patchPrefs({
                            deadlineLeads: toggleDeadlineLead(prefs.deadlineLeads, opt.minutes),
                          })
                        }
                        className={cx(
                          "nums cursor-pointer rounded-md border px-2 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45",
                          active
                            ? "border-primary bg-primary/12 text-foreground"
                            : "border-border/70 bg-card/60 text-muted-foreground hover:border-border hover:text-foreground",
                        )}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                  <span className="ml-1 text-[0.7rem] text-muted-foreground">
                    Up to {MAX_DEADLINE_LEADS}
                  </span>
                </div>
              )}
            </SettingsRow>

            <SettingsRow
              title="Exams"
              description={`The evening before (${clockLabel("18:00")}) and an hour before an exam starts.`}
              control={
                <Switch
                  aria-label="Exam reminders"
                  checked={prefs.exams}
                  disabled={!settings}
                  onCheckedChange={(v) => patchPrefs({ exams: v })}
                />
              }
            />

            <SettingsRow
              title="Classes"
              description="Before each scheduled lecture, lab or tutorial."
              control={
                <>
                  {prefs.classes && (
                    <div className="min-w-28 flex-none">
                      <Select
                        value={String(prefs.classLeadMin)}
                        disabled={!settings}
                        onValueChange={(v) => {
                          const n = Number(v);
                          if (Number.isInteger(n) && n >= 5 && n <= 60)
                            patchPrefs({ classLeadMin: n });
                        }}
                      >
                        <SelectTrigger size="sm" aria-label="Class reminder lead time">
                          <SelectValue className="nums">{prefs.classLeadMin} min</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {classLeadOptions.map((m) => (
                            <SelectItem key={m} value={String(m)}>
                              <span className="nums">{m} min</span>
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  )}
                  <Switch
                    aria-label="Class reminders"
                    checked={prefs.classes}
                    disabled={!settings}
                    onCheckedChange={(v) => patchPrefs({ classes: v })}
                  />
                </>
              }
            />

            <SettingsRow
              title="New grades"
              description="After a sync posts a grade in a course Hayzen already knows."
              control={
                <Switch
                  aria-label="New grade notifications"
                  checked={prefs.grades}
                  disabled={!settings}
                  onCheckedChange={(v) => patchPrefs({ grades: v })}
                />
              }
            />

            <SettingsRow
              title="Instructor feedback"
              description="After a sync finds new feedback on an assessment. Feedback text is never shown in the alert."
              control={
                <Switch
                  aria-label="Instructor feedback notifications"
                  checked={prefs.feedback}
                  disabled={!settings}
                  onCheckedChange={(v) => patchPrefs({ feedback: v })}
                />
              }
            />

            <SettingsRow
              title="Morning summary"
              description="One line listing what's due, exams and classes for the day."
              control={
                <>
                  {prefs.summary && (
                    <div className="min-w-28 flex-none">
                      <Select
                        value={prefs.summaryTime}
                        disabled={!settings}
                        onValueChange={(v) => {
                          if (v) patchPrefs({ summaryTime: v as ClockTime });
                        }}
                      >
                        <SelectTrigger size="sm" aria-label="Morning summary time">
                          <SelectValue className="nums">
                            {clockLabel(prefs.summaryTime)}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {summaryClockOptions.map((t) => (
                            <SelectItem key={t} value={t}>
                              <span className="nums">{clockLabel(t)}</span>
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  )}
                  <Switch
                    aria-label="Morning summary"
                    checked={prefs.summary}
                    disabled={!settings}
                    onCheckedChange={(v) => patchPrefs({ summary: v })}
                  />
                </>
              }
            />
          </SettingsGroup>

          <SettingsGroup>
            <SettingsRow
              title="Quiet hours"
              description="Hold alerts during these hours; anything still relevant shows once they end."
              control={
                <>
                  {prefs.quietHours && (
                    <div className="flex items-center gap-1.5">
                      <div className="min-w-28 flex-none">
                        <Select
                          value={prefs.quietStart}
                          disabled={!settings}
                          onValueChange={(v) => {
                            if (v) patchPrefs({ quietStart: v as ClockTime });
                          }}
                        >
                          <SelectTrigger size="sm" aria-label="Quiet hours start">
                            <SelectValue className="nums">
                              {clockLabel(prefs.quietStart)}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectPopup>
                            {quietStartOptions.map((t) => (
                              <SelectItem key={t} value={t}>
                                <span className="nums">{clockLabel(t)}</span>
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </div>
                      <span className="text-xs text-muted-foreground">to</span>
                      <div className="min-w-28 flex-none">
                        <Select
                          value={prefs.quietEnd}
                          disabled={!settings}
                          onValueChange={(v) => {
                            if (v) patchPrefs({ quietEnd: v as ClockTime });
                          }}
                        >
                          <SelectTrigger size="sm" aria-label="Quiet hours end">
                            <SelectValue className="nums">{clockLabel(prefs.quietEnd)}</SelectValue>
                          </SelectTrigger>
                          <SelectPopup>
                            {quietEndOptions.map((t) => (
                              <SelectItem key={t} value={t}>
                                <span className="nums">{clockLabel(t)}</span>
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </div>
                    </div>
                  )}
                  <Switch
                    aria-label="Quiet hours"
                    checked={prefs.quietHours}
                    disabled={!settings}
                    onCheckedChange={(v) => patchPrefs({ quietHours: v })}
                  />
                </>
              }
            />

            <SettingsRow
              title="Show grades on lock screen"
              description="Desktop notifications can appear on your lock screen. Off by default: alerts show only the course code and title. Turn on to include the score; instructor feedback text is never included."
              control={
                <Switch
                  aria-label="Show grades on lock screen"
                  checked={prefs.showGrades}
                  disabled={!settings}
                  onCheckedChange={(v) => patchPrefs({ showGrades: v })}
                />
              }
            />
          </SettingsGroup>
        </>
      )}
    </div>
  );
}

// ── University ───────────────────────────────────────────────────────────────
function University({ onError }: { readonly onError: (m: string | null) => void }) {
  const { settings, updateSettings, semester, transport, syncAll, syncing, refresh, mode } =
    useHayzen();
  const { syncProgress } = useSyncProgress();
  const { setConnectOpen } = useUi();
  const navigate = useNavigate();
  const now = useNow();
  const universities = useUniversities();
  const current = settings?.universityId ?? semester?.universityId ?? "carleton";
  const profile = getUniversity(current);
  const summary = universities.find((u) => u.id === current);
  const [signingInPlatform, setSigningInPlatform] = useState<ConnectionProvider | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const visiblePlatforms = visibleProviders(profile, summary?.capabilities, semester?.connections);

  const anyConnected = visiblePlatforms.some(
    (p) => connectionOf(semester?.connections, p)?.state === "connected",
  );

  const signInPlatform = async (platform: ConnectionProvider) => {
    setSigningInPlatform(platform);
    setLocalError(null);
    onError(null);
    try {
      const conn = await transport.call("brightspace.connect", { universityId: current, platform });
      await refresh();
      // Signing in to the exam schedule already syncs it.
      if (conn.state === "connected" && platform !== "western_exams") {
        await syncAll({ fresh: true });
      }
    } catch (e) {
      setLocalError(errorMessage(e));
    } finally {
      setSigningInPlatform(null);
    }
  };

  return (
    <div className="space-y-2.5">
      <SettingsGroup>
        <SettingsRow
          title="Your university"
          description="Sets letter grades, the GPA scale and which platforms Hayzen connects to."
          control={
            <div className="w-64">
              <Select
                value={current}
                disabled={!settings}
                onValueChange={(v) => {
                  if (!v) return;
                  onError(null);
                  updateSettings({ universityId: v as UniversityId }).catch((e) =>
                    onError(errorMessage(e)),
                  );
                }}
              >
                <SelectTrigger size="sm" aria-label="University">
                  <SelectValue>{summary?.name ?? current}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {universities.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          }
        />

        <div className="px-4 py-3">
          <CapabilityChips summary={summary} />
        </div>

        {mode === "live" && (
          <SettingsRow
            title="Setup"
            description="Walk through connecting your university and choosing an AI again."
            control={
              <Button size="sm" variant="outline" onClick={() => void navigate({ to: "/welcome" })}>
                Open setup
              </Button>
            }
          />
        )}

        <SettingsRow
          title="Workspace tour"
          description="Find your grades, study materials and assistant in the app."
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() => void navigate({ to: "/", search: { tour: true } })}
            >
              Take the tour
            </Button>
          }
        />

        {visiblePlatforms.map((p) => {
          const c = connectionOf(semester?.connections, p);
          const isThisSyncing = syncing && syncProgress?.platform === p;
          const isThisSigningIn = signingInPlatform === p;
          const needsNotice = awaitsNotice(p, profile, settings);
          const effectiveState = isThisSigningIn
            ? "waiting_for_signin"
            : isThisSyncing
              ? "syncing"
              : needsNotice
                ? "disconnected"
                : (c?.state ?? "disconnected");
          const needsAction =
            !needsNotice &&
            !isThisSyncing &&
            !isThisSigningIn &&
            (effectiveState === "needs_reauth" ||
              effectiveState === "disconnected" ||
              (effectiveState === "error" && !c?.unreadable));

          return (
            <div key={p} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className={cx("size-2 flex-none rounded-full", stateDot(effectiveState))} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {platformName(p, profile)}
                  </span>
                  <span
                    className={cx(
                      "text-xs",
                      effectiveState === "connected"
                        ? "text-success"
                        : effectiveState === "needs_reauth" || effectiveState === "error"
                          ? "text-destructive-foreground"
                          : effectiveState === "syncing" || effectiveState === "waiting_for_signin"
                            ? "text-primary"
                            : "text-muted-foreground",
                    )}
                  >
                    {isThisSigningIn
                      ? "Waiting for sign-in…"
                      : isThisSyncing
                        ? "Syncing…"
                        : needsNotice
                          ? "Needs your OK"
                          : CONNECTION_WORD[effectiveState]}
                  </span>
                  {c?.lastSuccessAt && !isThisSyncing && !isThisSigningIn && (
                    <span className="text-[0.7rem] tabular-nums text-muted-foreground">
                      · Synced {relativeTime(c.lastSuccessAt, now)}
                    </span>
                  )}
                </div>
                {c?.error && !needsNotice && !isThisSyncing && !isThisSigningIn && (
                  <p className="mt-0.5 text-xs text-destructive-foreground">{c.error}</p>
                )}
                {c?.notice && effectiveState === "connected" && (
                  <p className="mt-0.5 text-xs text-warning-foreground">{c.notice}</p>
                )}
              </div>
              {needsAction && mode === "live" && (
                <Button
                  size="xs"
                  variant={effectiveState === "needs_reauth" ? "default" : "outline"}
                  disabled={syncing || signingInPlatform !== null}
                  onClick={() => void signInPlatform(p)}
                >
                  <LogIn />
                  {effectiveState === "needs_reauth" ? "Sign in again" : "Sign in"}
                </Button>
              )}
              {p === "uachieve_audit" && !isThisSyncing && !isThisSigningIn && (
                <AuditNoticeControl universityId={current} />
              )}
              {(isThisSyncing || isThisSigningIn) && <Spinner className="size-3.5 text-primary" />}
            </div>
          );
        })}

        {mode === "live" && Boolean(window.hayzen) && isBrightspaceLms(getUniversity(current)) && (
          <SettingsRow
            title="Refresh Brightspace courses in the background"
            description="While Hayzen is open, re-sync your courses about every 30 minutes with your current sign-in, outside quiet hours. It never asks you to sign in. SIS and degree audit still sync manually."
            control={
              <Switch
                aria-label="Refresh Brightspace courses in the background"
                checked={settings?.backgroundSync ?? false}
                disabled={!settings}
                onCheckedChange={(checked) => {
                  onError(null);
                  void updateSettings({ backgroundSync: checked }).catch((e) =>
                    onError(errorMessage(e)),
                  );
                }}
              />
            }
          />
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 bg-muted/20 px-4 py-2.5">
          {anyConnected && mode === "live" && (
            <Button
              size="sm"
              variant="ghost"
              disabled={syncing || signingInPlatform !== null}
              onClick={() => void syncAll().catch((e) => setLocalError(errorMessage(e)))}
            >
              <RefreshCw className={syncing ? "animate-spin" : ""} />
              {syncing ? "Syncing…" : "Sync now"}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setConnectOpen(true)}>
            <Plug /> Manage connection
          </Button>
        </div>
      </SettingsGroup>

      {localError && (
        <Alert variant="error">
          <AlertCircle />
          <AlertTitle>Connection error</AlertTitle>
          <AlertDescription>{localError}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

// ── AI providers ─────────────────────────────────────────────────────────────
function KeyBadge({ p }: { readonly p: ProviderConfig }) {
  if (p.unavailable) return <Badge variant="outline">Status unavailable</Badge>;
  if (!p.requiresKey) {
    return <Badge variant="secondary">No key needed</Badge>;
  }
  return p.hasKey ? (
    <Badge variant="success">
      <KeyRound /> Key saved
    </Badge>
  ) : (
    <Badge variant="outline">No key yet</Badge>
  );
}

type ProviderChanged = (saved?: ProviderConfig) => void;

function DefaultButton({
  id,
  onChanged,
  onError,
}: {
  readonly id: AiProviderId;
  readonly onChanged: ProviderChanged;
  readonly onError: (message: string) => void;
}) {
  const { transport } = useHayzen();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          onChanged(
            await transport.call("ai.provider.save", { id, isDefault: true, enabled: true }),
          );
        } catch (e) {
          onError(errorMessage(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Star /> Set default
    </Button>
  );
}

function ChatGptCard({
  provider,
  onChanged,
}: {
  readonly provider: ProviderConfig | undefined;
  readonly onChanged: ProviderChanged;
}) {
  const { transport } = useHayzen();
  const [status, setStatus] = useState<ChatGptAuthStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    transport.call("ai.chatgpt.status").then(
      (s) => alive && setStatus(s),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [transport]);

  const act = async (method: "ai.chatgpt.signIn" | "ai.chatgpt.signOut") => {
    setBusy(true);
    setError(null);
    try {
      const next = await transport.call(method);
      setStatus(next);
      onChanged(
        provider && {
          ...provider,
          enabled: next.signedIn,
          hasKey: next.signedIn,
          accountEmail: next.email,
          isDefault: next.signedIn && provider.isDefault,
        },
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const signedIn = provider && !provider.unavailable ? provider.hasKey : status?.signedIn;
  const email = provider?.accountEmail ?? status?.email;
  return (
    <SettingsGroup divided={false} className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 max-w-md space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground">ChatGPT plan</h3>
            {signedIn && <Badge variant="success">Signed in</Badge>}
            {provider?.isDefault && <Badge variant="info">Default</Badge>}
          </div>
          <p className="text-xs leading-normal text-muted-foreground">
            {signedIn
              ? `Signed in${email ? ` as ${email}` : ""}. AI requests use your ChatGPT plan allowance and any credits you’ve allowed.`
              : "No API key needed. AI requests use your ChatGPT plan allowance, which can be shared with Codex."}
          </p>
          <a
            className="inline-block text-xs text-foreground underline underline-offset-2"
            href="https://chatgpt.com/settings/usage"
            target="_blank"
            rel="noreferrer"
          >
            Manage ChatGPT app limits
          </a>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {signedIn ? (
            <>
              {provider && !provider.isDefault && (
                <DefaultButton id="chatgpt_oauth" onChanged={onChanged} onError={setError} />
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void act("ai.chatgpt.signOut")}
              >
                <LogOut /> Sign out
              </Button>
            </>
          ) : (
            <Button size="sm" disabled={busy} onClick={() => void act("ai.chatgpt.signIn")}>
              {busy ? <Spinner /> : <LogIn />}
              {busy ? "Waiting for browser sign-in…" : "Sign in with ChatGPT"}
            </Button>
          )}
        </div>
      </div>
      {error && (
        <Alert variant="error" className="mt-3">
          <AlertCircle />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </SettingsGroup>
  );
}

const PROVIDER_BLURB: Partial<Record<AiProviderId, string>> = {
  claude_cli: "Your local Claude Code subscription — no API key.",
  agy_cli:
    "Uses your configured Antigravity CLI account and its applicable limits. Not Gemini web chat or NotebookLM.",
  codex_cli: "Uses the allowance tied to your local Codex CLI login. No API key.",
  ollama: "Free and fully local. Runs models on this computer.",
  openai_compat: "OpenAI, OpenRouter, Groq, LM Studio or any OpenAI-compatible endpoint.",
  anthropic: "Claude models with your Anthropic API key.",
  gemini:
    "Use a Google AI Studio key. Eligible Gemini API models have a free tier with separate limits.",
};

export function providerModelSubtitle(model: string): string | null {
  const friendly = modelFullName(model);
  if (!friendly || friendly.toLowerCase() === "default model") return null;
  return friendly;
}

function ProviderCard({
  p,
  onChanged,
}: {
  readonly p: ProviderConfig;
  readonly onChanged: ProviderChanged;
}) {
  const { transport } = useHayzen();
  const [open, setOpen] = useState(p.isDefault);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(p.model);
  const [baseUrl, setBaseUrl] = useState(p.baseUrl ?? "");
  const [models, setModels] = useState<string[] | null>(null);
  const [modelNames, setModelNames] = useState<Record<string, string>>({});
  const [customModel, setCustomModel] = useState(false);
  const [busy, setBusy] = useState<"save" | "test" | "remove" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const showBaseUrl = p.id === "ollama" || p.id === "openai_compat";
  const ready = isReady(p);
  const cli = p.id === "agy_cli" || p.id === "claude_cli" || p.id === "codex_cli";

  useEffect(() => {
    setModel(p.model);
    setBaseUrl(p.baseUrl ?? "");
    setModels(null);
    setModelNames({});
  }, [p.id, p.baseUrl]);
  useEffect(() => {
    setModel(p.model);
  }, [p.model]);

  const dirty =
    (!p.enabled && !p.requiresKey) ||
    apiKey.length > 0 ||
    model !== p.model ||
    (showBaseUrl && baseUrl !== (p.baseUrl ?? ""));

  const save = async () => {
    setBusy("save");
    setError(null);
    setResult(null);
    try {
      if (cli && !p.enabled) {
        const probe = await transport.call("ai.provider.test", { id: p.id });
        setResult(probe);
        if (!probe.ok) return;
      }
      const saved = await transport.call("ai.provider.save", {
        id: p.id,
        enabled: true,
        ...(apiKey ? { apiKey } : {}),
        ...(model.trim() ? { model: model.trim() } : {}),
        ...(showBaseUrl ? { baseUrl: baseUrl.trim() } : {}),
      });
      setApiKey(""); // write-only: never kept in the renderer
      onChanged(saved);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    setResult(null);
    setError(null);
    try {
      const r = await transport.call("ai.provider.test", { id: p.id });
      setResult({ ok: r.ok, message: r.message });
      if (r.ok && r.models) {
        setModels(r.models);
        setModelNames(r.modelNames ?? {});
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    setError(null);
    try {
      const removed = await transport.call("ai.provider.remove", { id: p.id });
      setResult(null);
      onChanged(removed);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const modelOptions =
    models?.length && !customModel ? [...new Set([model, ...models].filter(Boolean))] : null;
  const modelSubtitle = providerModelSubtitle(model);
  const modelHint =
    p.id === "agy_cli"
      ? "Use the provider default or paste an exact ID from agy models."
      : p.id === "codex_cli"
        ? "Use the Codex default or enter an exact ID supported by your CLI and account."
        : p.id === "claude_cli"
          ? (modelCostNote(p.id, model) ??
            "Use an exact ID or a Claude Code alias such as opus, sonnet or fable.")
          : "Test the saved connection to load models from this provider.";

  return (
    <div className="overflow-hidden rounded-xl border border-border/60 bg-card/40 shadow-xs/5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-accent/40"
      >
        <ChevronRight
          className={cx(
            "size-3.5 flex-none text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <span
          className={cx(
            "size-1.5 flex-none rounded-full",
            ready ? "bg-success" : "border border-muted-foreground/60",
          )}
        />
        <ProviderLogo id={p.id} />
        <span className="text-sm font-medium text-foreground">{p.label}</span>
        <KeyBadge p={p} />
        {p.isDefault && <Badge variant="info">Default</Badge>}
        <span className="ml-auto hidden max-w-[44%] truncate text-xs text-muted-foreground sm:block">
          {PROVIDER_BLURB[p.id]}
        </span>
      </button>

      {open && (
        <div className="space-y-3.5 border-t border-border/50 px-4 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {p.requiresKey && (
              <FieldBlock
                label="API key"
                hint={
                  p.hasKey
                    ? "A key is saved. Paste a new one to replace it."
                    : "Stored encrypted on this computer. Never shown again."
                }
              >
                <Input
                  type="password"
                  size="sm"
                  font="mono"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={p.hasKey ? "••••••••••••" : "Paste your key"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </FieldBlock>
            )}

            <FieldBlock label="Default model" hint={modelHint}>
              {modelOptions ? (
                <Select value={model} onValueChange={(v) => v && setModel(v)}>
                  <SelectTrigger size="sm" aria-label="Default model">
                    <SelectValue>{catalogModelName(model, modelNames[model])}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {modelOptions.map((m) => (
                      <SelectItem key={m} value={m}>
                        {catalogModelName(m, modelNames[m])}
                        {!models?.includes(m) && " (not listed)"}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              ) : (
                <>
                  {modelSubtitle && <p className="text-sm text-foreground">{modelSubtitle}</p>}
                  <Input
                    aria-label="Exact model ID"
                    size="sm"
                    font="mono"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    spellCheck={false}
                  />
                </>
              )}
              {models?.length ? (
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline underline-offset-2"
                  onClick={() => setCustomModel((v) => !v)}
                >
                  {customModel ? "Use the provider’s model list" : "Enter an exact model ID"}
                </button>
              ) : null}
            </FieldBlock>

            {showBaseUrl && (
              <FieldBlock label="Server URL">
                <Input
                  size="sm"
                  font="mono"
                  value={baseUrl}
                  spellCheck={false}
                  placeholder={
                    p.id === "ollama" ? "http://127.0.0.1:11434" : "https://api.openai.com/v1"
                  }
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              </FieldBlock>
            )}
          </div>

          {result && (
            <Alert variant={result.ok ? "success" : "error"}>
              {result.ok ? <CheckCircle2 /> : <AlertCircle />}
              <AlertTitle>
                {result.ok ? (cli ? "CLI detected" : "Connection works") : "Connection failed"}
              </AlertTitle>
              <AlertDescription>{result.message}</AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="error">
              <AlertCircle />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={!dirty || busy !== null} onClick={() => void save()}>
              {busy === "save" ? <Spinner /> : null}
              {busy === "save" ? "Saving…" : "Save"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null || (p.requiresKey && !p.hasKey)}
              onClick={() => void test()}
            >
              {busy === "test" ? <Spinner /> : <Zap />}
              {busy === "test" ? "Testing…" : "Test connection"}
            </Button>
            {!p.isDefault && ready && (
              <DefaultButton id={p.id} onChanged={onChanged} onError={setError} />
            )}
            {ready && cli && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => void remove()}
              >
                Disable
              </Button>
            )}
            {p.requiresKey && p.hasKey && (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto text-destructive-foreground"
                disabled={busy !== null}
                onClick={() => void remove()}
              >
                <Trash2 /> Remove key
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const PROVIDER_GROUPS: ReadonlyArray<{
  readonly title: string;
  readonly note: string;
  readonly ids: readonly AiProviderId[];
}> = [
  {
    title: "Local subscriptions",
    note: "Use the AI plans you already pay for, through their official CLIs on this computer.",
    ids: ["claude_cli", "agy_cli", "codex_cli"],
  },
  {
    title: "Local models",
    note: "No cloud AI quota when you connect to Ollama on this computer.",
    ids: ["ollama"],
  },
  {
    title: "API keys",
    note: "Bring your own key. Stored encrypted with your OS keychain.",
    ids: ["anthropic", "gemini", "openai_compat"],
  },
];

function AiProviders() {
  const { mode } = useHayzen();
  const { providers, error, refresh: load } = useProviderList();

  if (mode === "offline") {
    return (
      <div className="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
        AI providers are set up in the Hayzen desktop app. This window is an offline preview.
      </div>
    );
  }

  const chatgpt = providers?.find((p) => p.id === "chatgpt_oauth");
  const grouped = new Set(PROVIDER_GROUPS.flatMap((g) => g.ids));
  const others = (providers ?? []).filter((p) => p.id !== "chatgpt_oauth" && !grouped.has(p.id));

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border px-4 py-3">
        <h3 className="text-sm font-semibold text-foreground">
          Keep your Codex allowance for coding
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Choose Gemini with an AI Studio API key, or run a model locally with Ollama. Gemini limits
          and pricing are separate from your ChatGPT plan. Don’t send personal or confidential
          material on the Gemini free tier. Select the provider in Ask before sending.
        </p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground">
          <a
            className="underline underline-offset-2"
            href="https://aistudio.google.com/app/apikey"
            target="_blank"
            rel="noreferrer"
          >
            Get a Gemini API key
          </a>
          <a
            className="underline underline-offset-2"
            href="https://ai.google.dev/gemini-api/docs/pricing"
            target="_blank"
            rel="noreferrer"
          >
            Gemini pricing &amp; data usage
          </a>
          <a
            className="underline underline-offset-2"
            href="https://ollama.com/download"
            target="_blank"
            rel="noreferrer"
          >
            Get Ollama
          </a>
        </div>
      </div>
      <ChatGptCard provider={chatgpt} onChanged={load} />
      {(error || providers?.some((p) => p.unavailable)) && (
        <Alert variant="error">
          <AlertCircle />
          <AlertDescription>
            {error ?? "Couldn't check some connections."}{" "}
            <button type="button" className="underline" onClick={() => void load()}>
              Retry
            </button>
          </AlertDescription>
        </Alert>
      )}
      {PROVIDER_GROUPS.map((g) => {
        const items = (providers ?? []).filter((p) => g.ids.includes(p.id));
        if (items.length === 0) return null;
        return (
          <div key={g.title} className="space-y-2">
            <div className="px-1">
              <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground">
                {g.title}
              </p>
              <p className="text-xs text-muted-foreground">{g.note}</p>
            </div>
            <div className="space-y-2">
              {items.map((p) => (
                <ProviderCard key={p.id} p={p} onChanged={load} />
              ))}
            </div>
          </div>
        );
      })}
      {others.map((p) => (
        <ProviderCard key={p.id} p={p} onChanged={load} />
      ))}
    </div>
  );
}

// ── iPad & Mobile ────────────────────────────────────────────────────────────
interface PairedDeviceView {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: string;
  readonly pairedAt: string;
  readonly lastSeenAt: string;
}

export function isPhoneDevice(device: {
  readonly platform: string;
  readonly deviceName: string;
}): boolean {
  return device.platform === "ios" || /\b(iphone|ipod|phone)\b/i.test(device.deviceName);
}

interface LanTargetView {
  readonly address: string;
  readonly label: string;
  readonly kind: string;
  readonly url: string;
  readonly ipadUrl?: string;
}

interface TailscaleView {
  available: boolean;
  loggedIn: boolean;
  dnsName: string | null;
  tailscaleIp: string | null;
  certReady: boolean;
  saved: boolean;
  outdated: boolean;
  active: boolean;
  externalTls: boolean;
  error?: string;
}
/**
 * What has to happen before a QR code can be shown. "ask" opens the dialog: a certificate makes the
 * computer's name public, so only a name that was approved or already has one goes ahead.
 */
export function qrStep(
  current: TailscaleView | "wifi",
  approved: boolean,
  lanEnabled: boolean,
): "ask" | "tailscale" | "lan" | null {
  if (current === "wifi" || current.externalTls) return lanEnabled ? null : "lan";
  const { saved, outdated, loggedIn, dnsName, tailscaleIp } = current;
  const settled = saved && !outdated && loggedIn && dnsName && tailscaleIp;
  if (!settled) return approved ? "tailscale" : "ask";
  // Going through setup again also replaces a saved certificate that no longer loads.
  return current.active ? null : "tailscale";
}

interface LanStatusView {
  readonly lanEnabled: boolean;
  readonly lanTransport?: "https" | "http";
  readonly lanTransportError?: string | null;
  readonly lanPort: number | null;
  readonly lanUrls: ReadonlyArray<string>;
  readonly lanTargets?: ReadonlyArray<LanTargetView>;
}

interface PairingGrantView {
  readonly code: string;
  readonly expiresAt: string;
  readonly lanEnabled?: boolean;
  readonly lanPort?: number | null;
  readonly lanUrls: ReadonlyArray<string>;
  readonly ipadUrls?: ReadonlyArray<string>;
  readonly lanTargets?: ReadonlyArray<LanTargetView>;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

/** Keeps a `command` from a server message on one line, and selects all of it on one click. */
function withCommand(message: string): ReactNode[] {
  return message.split("`").map((part, i) =>
    i % 2 ? (
      <code
        key={i}
        className="inline-block max-w-full overflow-x-auto rounded bg-card px-1.5 align-bottom font-mono whitespace-nowrap text-foreground ring-1 ring-border select-all"
      >
        {part}
      </code>
    ) : (
      part
    ),
  );
}

function DevicesGroup() {
  const { transport, mode, settings, updateSettings } = useHayzen();
  const [devices, setDevices] = useState<ReadonlyArray<PairedDeviceView>>([]);
  const [tailscale, setTailscale] = useState<TailscaleView>();
  const [lanStatus, setLanStatus] = useState<LanStatusView | null>(null);
  const [grant, setGrant] = useState<PairingGrantView | null>(null);
  const [selectedAddress, setSelectedAddress] = useState<string | null>(null);
  const [justPairedDevice, setJustPairedDevice] = useState<PairedDeviceView | null>(null);
  const [busy, setBusy] = useState(false);
  const [lanBusy, setLanBusy] = useState(false);
  const [setup, setSetup] = useState<TailscaleView | "wifi">();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const now = useNow();

  const aliveRef = useRef(true);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const knownDeviceIdsRef = useRef<Set<string>>(new Set());
  const showQrButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const loadDevices = useCallback(() => {
    if (mode === "offline" || !transport.httpJson) return;
    transport
      .httpJson<{ devices: PairedDeviceView[] }>("/devices")
      .then((res) => {
        if (!aliveRef.current) return;
        setDevices(res.devices ?? []);
      })
      .catch(() => undefined);
  }, [mode, transport]);

  const checkTailscale = useCallback(() => {
    if (mode === "offline" || !transport.httpJson) return;
    void transport
      .httpJson<TailscaleView>("/pair/tailscale")
      .then((result) => {
        if (aliveRef.current) setTailscale(result);
      })
      .catch(() => undefined);
  }, [mode, transport]);
  useEffect(() => {
    checkTailscale();
  }, [checkTailscale]);
  const loadLanStatus = useCallback(() => {
    if (mode === "offline" || !transport.httpJson) return;
    transport
      .httpJson<LanStatusView>("/pair/status")
      .then((res) => {
        if (aliveRef.current) setLanStatus(res);
      })
      .catch(() => undefined);
  }, [mode, transport]);

  useEffect(() => {
    loadDevices();
    loadLanStatus();
  }, [loadDevices, loadLanStatus]);

  const forgetHttps = async () => {
    if (!transport.httpJson) return;
    setLanBusy(true);
    setError(null);
    setGrant(null);
    setSelectedAddress(null);
    try {
      const result = await transport.httpJson<LanStatusView & { tailscale: TailscaleView }>(
        "/pair/tailscale/disable",
        { method: "POST" },
      );
      setLanStatus(result);
      setTailscale(result.tailscale);
    } catch (e) {
      setError(errorMessage(e));
      loadLanStatus();
      checkTailscale();
    } finally {
      setLanBusy(false);
    }
  };
  const grantRemainingMs = grant ? Date.parse(grant.expiresAt) - tick : 0;
  const grantExpired = Boolean(grant && grantRemainingMs <= 0);

  // Countdown tick + auto-detect when a phone or tablet redeems the active QR code.
  useEffect(() => {
    const httpJson = transport.httpJson;
    if (!grant || mode === "offline" || !httpJson) return;
    setTick(Date.now());
    const clockTimer = setInterval(() => setTick(Date.now()), 1000);
    const pollTimer = setInterval(() => {
      if (Date.now() >= Date.parse(grant.expiresAt)) return;
      httpJson<{ devices: PairedDeviceView[] }>("/devices")
        .then((res) => {
          if (!aliveRef.current) return;
          const next = res.devices ?? [];
          setDevices(next);
          const added = next.find((d) => !knownDeviceIdsRef.current.has(d.deviceId));
          if (added) {
            knownDeviceIdsRef.current = new Set(next.map((d) => d.deviceId));
            setGrant(null);
            setJustPairedDevice(added);
          }
        })
        .catch(() => undefined);
    }, 2000);
    return () => {
      clearInterval(clockTimer);
      clearInterval(pollTimer);
    };
  }, [grant, mode, transport]);

  const showQrCode = async (approved?: TailscaleView | "wifi") => {
    if (!transport.httpJson || !lanStatus || busy || lanBusy) return;
    setBusy(true);
    setError(null);
    setGrant(null);
    setJustPairedDevice(null);
    try {
      // Use this response even if the initial Settings probe hasn't finished yet.
      const current = approved ?? (await transport.httpJson<TailscaleView>("/pair/tailscale"));
      if (!aliveRef.current) return;
      if (current !== "wifi") setTailscale(current);
      const step = qrStep(current, approved !== undefined, lanStatus.lanEnabled);
      if (step === "ask") {
        setSetup(current);
        return;
      }
      if (step === "tailscale" && current !== "wifi") {
        const next = await transport.httpJson<LanStatusView & { tailscale: TailscaleView }>(
          "/pair/tailscale/enable",
          { method: "POST", body: { hostname: current.dnsName } },
        );
        setLanStatus(next);
        setTailscale(next.tailscale);
      } else if (step === "lan") {
        const next = await transport.httpJson<LanStatusView>("/pair/lan", {
          method: "POST",
          body: { enabled: true, requireHttps: current !== "wifi" },
        });
        setLanStatus(next);
      } else {
        // Pairing may have come up by itself since Settings last looked.
        setLanStatus(await transport.httpJson<LanStatusView>("/pair/status"));
      }
      // Ask again: a device that paired since the last look would close the new code right away.
      const known = (await transport.httpJson<{ devices: PairedDeviceView[] }>("/devices")).devices;
      knownDeviceIdsRef.current = new Set(known.map((d) => d.deviceId));
      const res = await transport.httpJson<PairingGrantView>("/pair/grant", { method: "POST" });
      if (!aliveRef.current) return;
      setDevices(known);
      setGrant(res);
      setTick(Date.now());
      setSelectedAddress(res.lanTargets?.[0]?.address ?? null);
    } catch (e) {
      if (aliveRef.current) {
        setError(errorMessage(e));
        loadLanStatus();
        checkTailscale();
      }
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const requestQrCode = () => void showQrCode();
  const canUseWifi = lanStatus?.lanTransport === "http";
  // New QR code also retries an empty address list. Keep the transport the user chose.
  const refreshQrCode = () => void showQrCode(canUseWifi ? "wifi" : undefined);
  const ready = setup && setup !== "wifi" && setup.loggedIn && setup.dnsName && setup.tailscaleIp;

  const turnOff = async () => {
    if (!transport.httpJson) return;
    setLanBusy(true);
    setError(null);
    try {
      const next = await transport.httpJson<LanStatusView>("/pair/lan", {
        method: "POST",
        body: { enabled: false },
      });
      if (!aliveRef.current) return;
      setLanStatus(next);
      setGrant(null);
    } catch (e) {
      if (aliveRef.current) {
        setError(errorMessage(e));
        loadLanStatus();
      }
    } finally {
      if (aliveRef.current) setLanBusy(false);
    }
  };

  const revoke = async (deviceId: string) => {
    if (!transport.httpJson) return;
    setError(null);
    try {
      await transport.httpJson(`/devices/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
      loadDevices();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const targets = grant?.lanTargets ?? [];
  const activeTarget = targets.find((t) => t.address === selectedAddress) ?? targets[0] ?? null;
  const ipadUrl = activeTarget?.ipadUrl ?? grant?.ipadUrls?.[0] ?? null;
  const overTailscale = lanStatus?.lanTransport === "https" && !tailscale?.externalTls;

  const copyUrl = async () => {
    if (!ipadUrl) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(ipadUrl);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (mode === "offline") {
    return (
      <div className="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
        Pairing a phone, iPad, or tablet requires the Hayzen desktop app.
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <SettingsGroup>
        <SettingsRow
          title="Pair a phone, iPad, or tablet"
          description="Use HTTPS with Tailscale on both devices or your own certificate. Scan the QR code with your camera, then add Hayzen to the Home Screen."
          control={
            <Button
              ref={showQrButtonRef}
              size="sm"
              variant="outline"
              disabled={busy || lanBusy || !lanStatus}
              onClick={grant ? refreshQrCode : requestQrCode}
            >
              {busy ? <Spinner /> : <QrCodeIcon />}
              {grant ? "New QR code" : "Show QR code"}
            </Button>
          }
        />

        {canUseWifi && (
          <SettingsRow
            title="Local Wi-Fi without HTTPS"
            description="Others on the network can read your pairing code and study data. Use only a trusted private network. Sync drafts on every device before switching to HTTPS."
            control={
              <Button
                size="xs"
                variant="ghost"
                disabled={busy || lanBusy}
                onClick={() => setSetup("wifi")}
              >
                Use Wi-Fi instead
              </Button>
            }
          />
        )}

        {justPairedDevice && !grant && (
          <div className="flex items-center gap-2 bg-success/10 px-4 py-2.5 text-xs text-success-foreground">
            <CheckCircle2 className="size-4 flex-none text-success" />
            <span>
              Paired <strong>{justPairedDevice.deviceName}</strong>.{" "}
              {justPairedDevice.platform === "ios" || justPairedDevice.platform === "ipados" ? (
                <>
                  Tap Safari&apos;s Share &rarr; Add to Home Screen on your{" "}
                  {justPairedDevice.deviceName} for full-screen mode.
                </>
              ) : (
                <>Add Hayzen to your Home Screen from your browser menu for full-screen mode.</>
              )}
            </span>
          </div>
        )}

        {grant && (
          <div className="bg-muted/20 px-4 py-4">
            {ipadUrl ? (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className="relative flex-none self-center sm:self-start">
                  <div
                    className={cx(
                      "overflow-hidden rounded-xl bg-white p-2 shadow-xs ring-1 ring-border transition-opacity dark:folder:bg-[#e9e6dd] dark:folder:ring-0 dark:folder:[--qr-paper:#e9e6dd]",
                      grantExpired && "opacity-25",
                    )}
                  >
                    <QrCode value={ipadUrl} size={172} label="Mobile and iPad pairing QR code" />
                  </div>
                  {grantExpired && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-xl bg-background/70 p-2 text-center">
                      <span className="text-xs font-medium text-foreground">Code expired</span>
                      <Button
                        size="xs"
                        variant="default"
                        disabled={busy || lanBusy}
                        onClick={refreshQrCode}
                      >
                        <RefreshCw /> Refresh QR
                      </Button>
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2.5 text-xs">
                  <span className="block font-medium text-foreground folder:font-display folder:text-base folder:font-bold">
                    Scan with your phone or iPad camera
                  </span>

                  <ol className="list-decimal space-y-1 pl-4 text-muted-foreground folder:list-none folder:space-y-2.5 folder:pl-0 folder:text-[0.8125rem] folder:text-foreground/85">
                    {[
                      overTailscale ? (
                        <>
                          Install Tailscale on your phone or tablet, sign in to the same account as
                          this computer and switch it on.
                        </>
                      ) : (
                        <>Make sure your phone or tablet is on the same Wi-Fi network.</>
                      ),
                      <>
                        Point the Camera app at the QR code and open the link.
                        {overTailscale && (
                          <>
                            {" "}
                            If an iPhone or iPad says “This Connection Is Not Secure”, don&apos;t
                            continue. It&apos;s usually iCloud Private Relay: in the device&apos;s
                            Settings &rarr; Wi-Fi &rarr; &#9432;, turn off{" "}
                            <strong className="font-medium text-foreground folder:font-bold">
                              Limit IP Address Tracking
                            </strong>
                            , then scan again.
                          </>
                        )}
                      </>,
                      <>
                        On iPhone or iPad, tap{" "}
                        <strong className="font-medium text-foreground folder:font-bold">
                          Share &rarr; Add to Home Screen
                        </strong>
                        , then open Hayzen from the Home Screen. On Android, open the browser menu
                        &rarr;{" "}
                        <strong className="font-medium text-foreground folder:font-bold">
                          Add to Home screen
                        </strong>
                        .
                      </>,
                    ].map((step, i) => (
                      <li key={i} className="folder:flex folder:items-start folder:gap-3">
                        <span className="hidden size-6 flex-none place-items-center rounded-[7px] border-[1.5px] border-input bg-(--surface-raised) text-[0.7rem] font-bold text-foreground folder:grid">
                          {i + 1}
                        </span>
                        <span className="folder:pt-0.5">{step}</span>
                      </li>
                    ))}
                  </ol>

                  <span className="block font-mono text-[0.72rem] text-muted-foreground">
                    {grantExpired ? "Expired" : `Expires in ${formatCountdown(grantRemainingMs)}`}
                  </span>

                  {targets.length > 1 && (
                    <div className="space-y-1 pt-0.5">
                      <div className="text-[0.7rem] text-muted-foreground">Network address</div>
                      <div className="flex flex-wrap gap-1.5">
                        {targets.map((t) => {
                          const active = t.address === activeTarget?.address;
                          return (
                            <button
                              key={t.address}
                              type="button"
                              onClick={() => setSelectedAddress(t.address)}
                              className={cx(
                                "rounded-md border px-2 py-1 font-mono text-[0.68rem] transition-colors",
                                active
                                  ? "border-primary bg-primary/10 text-foreground"
                                  : "border-border bg-card text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {t.label} · {t.address}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button size="xs" variant="outline" onClick={() => void copyUrl()}>
                      {copied ? <Check className="text-success" /> : <Copy />}
                      {copied ? "Copied link" : "Copy link"}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setGrant(null)}>
                      Hide
                    </Button>
                    {lanStatus?.lanEnabled && devices.length === 0 && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={lanBusy || busy || !lanStatus}
                        onClick={() => void turnOff()}
                      >
                        Turn off pairing
                      </Button>
                    )}
                    <span className="ml-auto text-[0.68rem] text-muted-foreground">
                      Code:{" "}
                      <code className="rounded bg-card px-1.5 py-0.5 font-mono text-foreground ring-1 ring-border">
                        {grant.code.replace(/^(\d{3})(\d{3})$/, "$1 $2")}
                      </code>
                    </span>
                  </div>

                  <p className="text-[0.68rem] text-muted-foreground">
                    {lanStatus?.lanTransport === "https"
                      ? "Open the HTTPS link only if your device trusts the certificate. Do not continue past a trust warning."
                      : "This link uses unencrypted HTTP. Use a trusted private network or encrypted overlay, never public Wi-Fi."}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                <p className="font-medium text-warning-foreground">
                  No Wi-Fi or local network address detected.
                </p>
                <p className="text-muted-foreground">
                  Connect this computer to Wi-Fi (same network as your phone or tablet), then click{" "}
                  <strong>New QR code</strong>.
                </p>
              </div>
            )}
          </div>
        )}

        <SettingsRow
          title="Allow phone and tablet pairing"
          description={
            lanStatus?.lanEnabled
              ? lanStatus.lanTransport === "https"
                ? "On · HTTPS with your configured certificate. Only paired devices can access study data."
                : "On · Unencrypted HTTP. Use only on a trusted private network or encrypted overlay."
              : lanStatus?.lanTransport === "https"
                ? "Off · HTTPS required. No unencrypted fallback."
                : "Off. Choose Show QR code to set up HTTPS."
          }
          control={
            <Switch
              checked={lanStatus?.lanEnabled ?? false}
              disabled={lanBusy || busy || !lanStatus}
              onCheckedChange={(checked) => (checked ? requestQrCode() : void turnOff())}
              aria-label="Allow phone and tablet pairing"
            />
          }
        />

        <SettingsRow
          title="Show your chats on your phone"
          description={
            settings?.shareChats
              ? "On · Every paired device can read and continue all chats on this computer. Renaming and deleting stay here."
              : "Off · Paired devices can't open the chats on this computer."
          }
          control={
            <Switch
              checked={settings?.shareChats ?? false}
              disabled={!settings}
              onCheckedChange={(checked) => {
                setError(null);
                void updateSettings({ shareChats: checked }).catch((e) =>
                  setError(errorMessage(e)),
                );
              }}
              aria-label="Show your chats on your phone"
            />
          }
        />

        {tailscale?.saved && !tailscale.externalTls && !lanStatus?.lanTransportError && (
          <SettingsRow
            title="Tailscale HTTPS"
            description={
              tailscale.outdated
                ? "Your Tailscale address changed. Choose Show QR code to confirm the new name."
                : (lanStatus?.lanUrls[0] ?? "Your certificate is saved.")
            }
            control={
              <Button size="xs" variant="outline" disabled={lanBusy || busy} onClick={forgetHttps}>
                Turn off HTTPS
              </Button>
            }
          />
        )}
        {lanStatus?.lanTransportError && !lanStatus.lanEnabled && (
          <SettingsRow
            title="Secure pairing unavailable"
            description={withCommand(lanStatus.lanTransportError)}
            control={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={lanBusy || busy || !lanStatus}
                  onClick={requestQrCode}
                >
                  Retry HTTPS
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={lanBusy || busy || !tailscale}
                  onClick={() => void (tailscale?.saved ? forgetHttps() : turnOff())}
                >
                  Forget saved HTTPS preference
                </Button>
              </div>
            }
          />
        )}

        {devices.map((d) => (
          <SettingsRow
            key={d.deviceId}
            title={
              <span className="flex items-center gap-2">
                {isPhoneDevice(d) ? (
                  <Smartphone className="size-3.5 text-muted-foreground" />
                ) : (
                  <Tablet className="size-3.5 text-muted-foreground" />
                )}
                {d.deviceName}
                <Badge variant="secondary">{d.platform}</Badge>
              </span>
            }
            description={`Last active ${relativeTime(d.lastSeenAt, now)} · scoped access (Today, courses, flashcards, materials, notes & Ask)`}
            control={
              <Button
                size="xs"
                variant="ghost"
                className="text-destructive-foreground"
                onClick={() => void revoke(d.deviceId)}
              >
                <Trash2 /> Revoke
              </Button>
            }
          />
        ))}
      </SettingsGroup>

      {error && (
        <Alert variant="error">
          <AlertCircle />
          <AlertDescription>{withCommand(error)}</AlertDescription>
        </Alert>
      )}

      <Dialog open={!!setup} onOpenChange={(open) => !open && setSetup(undefined)}>
        <DialogPopup className="max-w-md" finalFocus={showQrButtonRef}>
          <DialogHeader>
            <DialogTitle>
              {setup === "wifi" ? "Use unencrypted Wi-Fi?" : "Pair securely with Tailscale"}
            </DialogTitle>
            <DialogDescription>
              {setup === "wifi" ? (
                "Others on this network can read the pairing code and your study data. Only continue on a trusted private network."
              ) : ready ? (
                <>
                  {setup?.outdated && "Your Tailscale address changed. "}
                  Requesting a certificate makes <strong>{setup?.dnsName}</strong> public. Sync
                  drafts on all paired devices before switching, then scan a new code.
                  {!setup?.certReady && " Allow HTTPS certificates in Tailscale DNS settings."}
                </>
              ) : (
                (setup?.error ?? "Install Tailscale on both devices, sign in and turn it on.")
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap">
            <Button variant="ghost" onClick={() => setSetup(undefined)}>
              Cancel
            </Button>
            {setup !== "wifi" && canUseWifi && (
              <Button variant="ghost" onClick={() => setSetup("wifi")}>
                Use Wi-Fi instead
              </Button>
            )}
            {setup && setup !== "wifi" && !setup.certReady && (
              <Button
                variant="outline"
                onClick={() =>
                  void window.hayzen?.openExternal(
                    setup.loggedIn
                      ? "https://login.tailscale.com/admin/dns"
                      : "https://tailscale.com/download",
                  )
                }
              >
                {setup.loggedIn ? "DNS settings" : "Get Tailscale"}
              </Button>
            )}
            <Button
              disabled={busy || lanBusy}
              onClick={() => {
                setSetup(undefined);
                void showQrCode(setup === "wifi" || ready ? setup : undefined);
              }}
            >
              {setup === "wifi"
                ? "Use Wi-Fi & show QR"
                : ready
                  ? "Set up HTTPS & show QR"
                  : "Check again"}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

// ── Local MCP ────────────────────────────────────────────────────────────────
function McpGroup() {
  const { transport, mode } = useHayzen();
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    transport.call("mcp.status").then(
      (s) => alive && setStatus(s),
      () => undefined,
    );
    return () => {
      alive = false;
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, [transport]);

  const toggle = async (enabled: boolean) => {
    setError(null);
    try {
      setStatus(await transport.call("mcp.setEnabled", { enabled }));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const copy = async () => {
    setError(null);
    try {
      const cfg = await transport.call("mcp.revealConfig");
      await navigator.clipboard.writeText(cfg.claudeDesktopConfig);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2400);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="space-y-2.5">
      <SettingsGroup>
        <SettingsRow
          title="Let other AI apps read Hayzen"
          description={
            status?.enabled ? (
              <span className="font-mono text-xs">
                On · {status.toolCount} read-only tools
                {status.endpointUrl ? ` · ${status.endpointUrl}` : ""}
              </span>
            ) : (
              "Off. Claude Desktop and other MCP clients can't see your semester."
            )
          }
          control={
            <Switch
              aria-label="Local MCP server"
              checked={status?.enabled ?? false}
              disabled={mode === "offline" || !status}
              onCheckedChange={(v) => void toggle(v)}
            />
          }
        />
        {status?.enabled && (
          <SettingsRow
            title="Claude Desktop"
            description="Copies the config snippet, including this computer's private access token."
            control={
              <Button size="sm" variant="outline" onClick={() => void copy()}>
                {copied ? <Check className="text-success" /> : <Copy />}
                {copied ? "Copied" : "Copy config"}
              </Button>
            }
          />
        )}
      </SettingsGroup>
      {error && (
        <Alert variant="error">
          <AlertCircle />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

// ── Data ─────────────────────────────────────────────────────────────────────
function DataGroup() {
  const { transport, mutate, mode, semester } = useHayzen();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const wipeTriggerRef = useRef<HTMLButtonElement>(null);
  const wipeInputRef = useRef<HTMLInputElement>(null);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const exportJson = () =>
    run("export", async () => {
      const data = await transport.call("data.export");
      downloadText(
        `hayzen-export-${data.exportedAt.slice(0, 10)}.json`,
        JSON.stringify(data, null, 2),
        "application/json",
      );
    });

  return (
    <div className="space-y-2.5">
      <SettingsGroup>
        <SettingsRow
          title="Export"
          description="Everything Hayzen knows about your semester, as one JSON file."
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null || mode === "offline"}
              onClick={() => void exportJson()}
            >
              <Download /> Export JSON
            </Button>
          }
        />
        <SettingsRow
          title="Demo semester"
          description={
            semester?.origin === "demo"
              ? "The demo is loaded. It's stored separately from your own data."
              : "Explore Hayzen with sample courses, exams and a degree audit. Your own data stays separate."
          }
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void run("demo", async () => void (await mutate("demo.load")))}
            >
              <RotateCcw /> {semester?.origin === "demo" ? "Reset demo" : "Load demo"}
            </Button>
          }
        />
        <SettingsRow
          title="Wipe all data"
          description="Deletes courses, history, chats and saved keys from this computer. This can't be undone."
          control={
            <Button
              ref={wipeTriggerRef}
              size="sm"
              variant="destructive-outline"
              disabled={mode === "offline"}
              onClick={() => {
                setConfirmText("");
                setWipeOpen(true);
              }}
            >
              <Trash2 /> Wipe…
            </Button>
          }
        />
      </SettingsGroup>

      {error && (
        <Alert variant="error">
          <AlertCircle />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Dialog open={wipeOpen} onOpenChange={setWipeOpen}>
        <DialogPopup className="max-w-md" initialFocus={wipeInputRef} finalFocus={wipeTriggerRef}>
          <DialogHeader>
            <DialogTitle>Wipe everything?</DialogTitle>
            <DialogDescription>
              Hayzen will forget your semester, change history, chats, and every saved key and
              sign-in on this computer.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <FieldBlock label='Type "delete" to confirm'>
              <Input
                ref={wipeInputRef}
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="delete"
              />
            </FieldBlock>
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setWipeOpen(false)}>
              Keep my data
            </Button>
            <Button
              variant="destructive"
              disabled={confirmText.trim().toLowerCase() !== "delete" || busy !== null}
              onClick={() =>
                void run("wipe", async () => {
                  await transport.call("data.wipeAll", { confirm: "DELETE_MY_DATA" });
                  providerList(transport).clear();
                  // Settings, theme, setup state and every cache start over, so start the window over too.
                  window.location.hash = "#/";
                  window.location.reload();
                })
              }
            >
              {busy === "wipe" ? "Wiping…" : "Wipe all data"}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

// ── Updates ──────────────────────────────────────────────────────────────────
function UpdatesGroup() {
  const { state, error, run } = useDesktopUpdate();
  const { syncing } = useHayzen();
  const now = useNow();
  if (!state) return null;

  const action = primaryUpdateAction(state);
  const busy = state.status === "checking" || state.status === "downloading";
  const checkedAgo = state.checkedAt ? relativeTime(state.checkedAt, now) : null;
  const blockedBySync = action === "install" && syncing;

  return (
    <div className="space-y-2.5">
      <SettingsGroup>
        <SettingsRow
          title={`Hayzen ${state.currentVersion}`}
          description={
            <>
              {updateStatusLine(state, checkedAgo)}
              {state.releaseUrl && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="cursor-pointer font-medium text-foreground underline underline-offset-2"
                    onClick={() => void window.hayzen?.openExternal(state.releaseUrl!)}
                  >
                    Release notes
                  </button>
                </>
              )}
            </>
          }
          control={
            action === "none" ? (
              busy ? (
                <Spinner className="size-4" />
              ) : null
            ) : (
              <Button
                size="sm"
                variant={action === "install" ? "default" : "outline"}
                disabled={busy || blockedBySync}
                title={blockedBySync ? "Finish syncing first" : undefined}
                onClick={() => void run(action)}
              >
                {action === "install" ? (
                  <RotateCcw />
                ) : action === "check" ? (
                  <RefreshCw />
                ) : (
                  <Download />
                )}
                {ACTION_LABEL[action]}
              </Button>
            )
          }
        />
      </SettingsGroup>
      {error && (
        <Alert variant="error">
          <AlertCircle />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

export function pickActiveSettingsSection(
  sections: ReadonlyArray<{ readonly id: string; readonly top: number }>,
  scroller: {
    readonly top: number;
    readonly scrollTop: number;
    readonly clientHeight: number;
    readonly scrollHeight: number;
  },
  stickyOffset: number,
): string | null {
  if (sections.length === 0) return null;
  if (scroller.scrollTop <= 8) return sections[0]!.id;
  if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8) {
    return sections[sections.length - 1]!.id;
  }
  const threshold = scroller.top + stickyOffset;
  let active = sections[0]!.id;
  for (const section of sections) {
    if (section.top <= threshold) active = section.id;
    else break;
  }
  return active;
}

export default function SettingsPage() {
  const hash = useRouterState({ select: (s) => s.location.hash });
  const [error, setError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<string>(hash || "appearance");
  const navRef = useRef<HTMLElement>(null);
  const jumpLockUntilRef = useRef(0);

  const visibleSections = SECTIONS.filter(([id]) => id !== "updates" || HAS_UPDATER);

  useEffect(() => {
    if (!hash) return;
    setActiveSection(hash);
    jumpLockUntilRef.current = Date.now() + 650;
    const t = setTimeout(
      () => document.getElementById(hash)?.scrollIntoView({ block: "start", behavior: "smooth" }),
      60,
    );
    return () => clearTimeout(t);
  }, [hash]);

  useEffect(() => {
    const scroller = document.getElementById("main");
    if (!scroller) return;
    const ids = SECTIONS.filter(([id]) => id !== "updates" || HAS_UPDATER).map(([id]) => id);
    let resyncTimer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      const remaining = jumpLockUntilRef.current - Date.now();
      if (remaining > 0) {
        if (!resyncTimer) {
          resyncTimer = setTimeout(() => {
            resyncTimer = null;
            sync();
          }, remaining + 20);
        }
        return;
      }
      if (resyncTimer) {
        clearTimeout(resyncTimer);
        resyncTimer = null;
      }
      const scrollerRect = scroller.getBoundingClientRect();
      const stickyOffset = (navRef.current?.getBoundingClientRect().height ?? 48) + 24;
      const sections: Array<{ id: string; top: number }> = [];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el) sections.push({ id, top: el.getBoundingClientRect().top });
      }
      const next = pickActiveSettingsSection(
        sections,
        {
          top: scrollerRect.top,
          scrollTop: scroller.scrollTop,
          clientHeight: scroller.clientHeight,
          scrollHeight: scroller.scrollHeight,
        },
        stickyOffset,
      );
      if (next) setActiveSection((prev) => (prev === next ? prev : next));
    };
    const unlock = () => {
      jumpLockUntilRef.current = 0;
    };
    scroller.addEventListener("scroll", sync, { passive: true });
    scroller.addEventListener("wheel", unlock, { passive: true });
    scroller.addEventListener("touchstart", unlock, { passive: true });
    scroller.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
    return () => {
      if (resyncTimer) clearTimeout(resyncTimer);
      scroller.removeEventListener("scroll", sync);
      scroller.removeEventListener("wheel", unlock);
      scroller.removeEventListener("touchstart", unlock);
      scroller.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  return (
    <div className="enter mx-auto max-w-[820px] pb-16">
      <PageHeader title="Settings" />

      <nav
        ref={navRef}
        aria-label="Settings sections"
        className="sticky top-0 z-10 -mx-1 mb-3 flex flex-wrap gap-1 border-b border-border/60 bg-background/90 px-1 py-2 backdrop-blur"
      >
        {visibleSections.map(([id, label]) => (
          <button
            type="button"
            key={id}
            aria-current={activeSection === id ? "location" : undefined}
            onClick={() => {
              setActiveSection(id);
              jumpLockUntilRef.current = Date.now() + 650;
              document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "smooth" });
            }}
            className={cx(
              "cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
              activeSection === id
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && (
        <Alert variant="error" className="mb-3">
          <AlertCircle />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <SettingsSection
        id="appearance"
        title="Appearance"
        note="Palette, themes, light or dark, contrast and size."
      >
        <Appearance onError={setError} />
      </SettingsSection>

      <SettingsSection
        id="notifications"
        title="Notifications"
        note="Lock-screen safe by default: course code and title only unless you opt in to scores."
      >
        <Notifications onError={setError} />
      </SettingsSection>

      <SettingsSection
        id="university"
        title="University"
        note="Connect your school’s learning platform, student portal and degree audit when available."
      >
        <University onError={setError} />
      </SettingsSection>

      <SettingsSection
        id="ai"
        title="AI providers"
        note="Pick any provider and model — switch per message from the composer. Keys never leave this computer."
      >
        <AiProviders />
      </SettingsSection>

      <SettingsSection
        id="devices"
        title="iPad & Mobile"
        note="Pair over local Wi-Fi or Tailscale. Check classes, review cards or write on saved pages offline."
      >
        <DevicesGroup />
      </SettingsSection>

      <SettingsSection
        id="mcp"
        title="Local MCP server"
        note="Off by default. Only apps on this computer that you give the config to can connect."
      >
        <McpGroup />
      </SettingsSection>

      <SettingsSection id="privacy" title="Privacy" note="Usage sharing is optional.">
        <Privacy />
      </SettingsSection>

      <SettingsSection id="data" title="Your data" note="Stored locally on this computer.">
        <DataGroup />
        <CampusExportPreview />
      </SettingsSection>

      {HAS_UPDATER && (
        <SettingsSection
          id="updates"
          title="Updates"
          note="Downloads only when you say so. Your data stays put across updates."
        >
          <UpdatesGroup />
        </SettingsSection>
      )}
    </div>
  );
}
