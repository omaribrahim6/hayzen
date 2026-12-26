import { BrowserWindow, type Session } from "electron";
import { isSsoLogoutUrl } from "@hayzen/core";
import { signInWindowTitle } from "./browser-session.js";

const origin = "https://w2prod.sis.yorku.ca";
const path = "/Apps/WebObjects/cdm.woa/";
const entry = origin + path + "wa/DirectAction/cds";
const windowTitle = "York Timetable — Hayzen";

// The user chooses a session in York's own UI. Never return the page URL, HTML or form fields.
export const yorkTableScript = `(() => {
 if(location.origin !== "${origin}" || !location.pathname.startsWith("${path}")) return null;
 const lines=[];
 let chars=0;
 for(const table of document.querySelectorAll("table")){
   const header=table.rows[0];
   if(!header || header.cells.length!==9)continue;
   const values=row=>Array.from(row.cells,cell=>cell.innerText.replace(/\\s+/g," ").trim());
   if(values(header).join(" ").toLowerCase()!=="course term dates sec type days start time duration room")continue;
   if(table.rows.length>151)return null;
   for(const row of Array.from(table.rows).slice(1)){
     if(row.cells.length!==9)return null;
     const fields=values(row);
     if(fields.some(value=>value.length>180)||lines.length>=150)return null;
     const line=fields.join("\\t");
     chars+=line.length+(lines.length?1:0);
     if(chars>65536)return null;
     lines.push(line);
   }
 }
 return lines.length?lines.join("\\n"):null;
})()`;

export function readYorkTimetable(parent: BrowserWindow, session: Session): Promise<string | null> {
  const win = new BrowserWindow({
    parent,
    modal: true,
    width: 1080,
    height: 780,
    title: signInWindowTitle(windowTitle, entry),
    autoHideMenuBar: true,
    webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));

  const refreshTitle = () => {
    if (!win.isDestroyed()) win.setTitle(signInWindowTitle(windowTitle, wc.getURL() || entry));
  };
  win.on("page-title-updated", (evt) => {
    evt.preventDefault();
    refreshTitle();
  });
  wc.on("did-navigate", refreshTitle);
  wc.on("did-navigate-in-page", refreshTitle);

  const guardNavigation = (evt: Electron.Event, url: string) => {
    if (!/^https:\/\//i.test(url) || isSsoLogoutUrl(url)) evt.preventDefault();
  };
  wc.on("will-navigate", guardNavigation);
  wc.on("will-redirect", guardNavigation);

  const flushCookies = () => {
    void session.cookies.flushStore().catch(() => undefined);
  };

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!win.isDestroyed()) win.destroy();
    }, 300000);
    win.once("closed", () => {
      clearTimeout(timer);
      flushCookies();
      resolve(null);
    });
    wc.on("did-finish-load", async () => {
      if (!wc.getURL().startsWith(origin + path)) return;
      const result: unknown = await wc
        .executeJavaScriptInIsolatedWorld(1001, [{ code: yorkTableScript }])
        .catch(() => null);
      if (!win.isDestroyed() && typeof result === "string") {
        flushCookies();
        resolve(result.length <= 65536 ? result : null);
        win.destroy();
      }
    });
    void win.loadURL(entry).catch(() => {
      if (!win.isDestroyed()) win.destroy();
    });
  });
}
