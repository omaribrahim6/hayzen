import type { ThemeId, ThemePack } from "@hayzen/contracts";
import { serializeThemePack } from "@hayzen/core";
import { useCallback, useMemo } from "react";
import { downloadText } from "~/lib/download";
import {
  galleryEntries,
  installThemePatch,
  readThemeFile,
  removeThemePatch,
  stockPalettePatch,
  themeFileName,
} from "~/lib/themePacks";
import { activeThemePack } from "~/lib/themeRuntime";
import { useHayzen } from "~/state/store";

export interface ThemeImportResult {
  readonly installed: ReadonlyArray<ThemePack>;
  /** One line per file that couldn't be used, with the file's name. */
  readonly errors: ReadonlyArray<string>;
}

/** Theme gallery actions shared by Settings → Appearance, the command palette and the window drop zone. */
export function useThemeGallery() {
  const { settings, updateSettings } = useHayzen();
  const entries = useMemo(() => galleryEntries(settings), [settings]);
  const active = useMemo(() => activeThemePack(settings), [settings]);

  const pickTheme = useCallback(
    async (pack: ThemePack) => {
      if (!settings) return;
      await updateSettings(installThemePatch(settings, pack));
    },
    [settings, updateSettings],
  );

  const removeTheme = useCallback(
    async (id: string) => {
      if (!settings) return;
      await updateSettings(removeThemePatch(settings, id));
    },
    [settings, updateSettings],
  );

  const pickStockPalette = useCallback(
    (id: ThemeId) => updateSettings(stockPalettePatch(id)),
    [updateSettings],
  );

  /** Validates and installs every `.hayzen-theme.json` among `files`; the last good one goes in use. */
  const importThemeFiles = useCallback(
    async (files: ReadonlyArray<File>): Promise<ThemeImportResult> => {
      if (!settings) return { installed: [], errors: ["Settings are still loading"] };
      const installed: ThemePack[] = [];
      const errors: string[] = [];
      let next = { installedThemes: settings.installedThemes, themePackId: settings.themePackId };
      for (const file of files) {
        if (!file.name.toLowerCase().endsWith(".json")) {
          errors.push(`${file.name}: not a .hayzen-theme.json file`);
          continue;
        }
        const res = await readThemeFile(file);
        if (!res.ok) {
          errors.push(
            `${file.name}: ${res.errors[0] ?? "not a valid theme"}${res.errors.length > 1 ? ` (+${res.errors.length - 1} more)` : ""}`,
          );
          continue;
        }
        try {
          next = installThemePatch(next, res.pack);
          installed.push(res.pack);
        } catch (e) {
          errors.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (installed.length > 0) await updateSettings(next);
      return { installed, errors };
    },
    [settings, updateSettings],
  );

  const exportActive = useCallback(() => {
    if (!active) return;
    downloadText(themeFileName(active), serializeThemePack(active), "application/json");
  }, [active]);

  return {
    settings,
    entries,
    active,
    pickTheme,
    removeTheme,
    pickStockPalette,
    importThemeFiles,
    exportActive,
  };
}
