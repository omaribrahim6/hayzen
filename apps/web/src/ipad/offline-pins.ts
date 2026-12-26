import type { CourseMaterial, MaterialId } from "@hayzen/contracts";
import type { RpcTransport } from "~/rpc/client";
import {
  retainSyncedInk,
  editPin,
  readPin,
  savePin,
  PDF_LIMIT,
  type Scope,
  type Pin,
} from "./offline-notebook-vault";

export async function downloadPin(scope: Scope, m: CourseMaterial, transport: RpcTransport) {
  if (m.notebook) {
    const { binding, notebook } = await transport.call("notebooks.offlineSnapshot", { id: m.id });
    if (binding !== scope.binding) throw new Error("Workspace changed.");
    return savePin(scope, notebook);
  }
  const file = m.sha256 ? m : await transport.call("materials.download", { id: m.id });
  const url = file.sha256 && transport.fileUrl(file.sha256);
  if (!url || !file.sha256 || file.mimeType !== "application/pdf")
    throw new Error("PDF unavailable.");
  if (file.byteSize > PDF_LIMIT) throw new Error("Choose a PDF up to 20 MiB.");
  const response = await fetch(url, { cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error("Could not download this PDF.");
  const blob = await response.blob();
  const ink = await transport.call("annotations.list", { materialId: file.id, layer: "student" });
  return savePin(
    scope,
    {
      materialId: file.id,
      title: file.title,
      layout: file.sha256,
      pages: [{ key: "pdf_1", paper: "blank" }],
      ink: ink
        .filter((a) => a.strokes.length || a.rects.length)
        .map((a) => ({ page: a.pageNumber, strokes: a.strokes, rects: a.rects, color: a.color })),
    },
    blob,
  );
}

type PinTransport = Pick<RpcTransport, "call" | "status">;
const syncing = new Map<string, Promise<Pin>>();

export function syncPin(scope: Scope, id: MaterialId, transport: PinTransport) {
  const key = scope.binding + ":" + id;
  const active = syncing.get(key);
  if (active) return active;
  const work = replayPin(scope, id, transport).finally(() => syncing.delete(key));
  syncing.set(key, work);
  return work;
}

export async function syncOpenPin(
  scope: Scope,
  id: MaterialId,
  transport: PinTransport,
  update: (pin: Pin) => void,
) {
  try {
    update(await syncPin(scope, id, transport));
  } catch (error) {
    update(await readPin(scope, id));
    throw error;
  }
}

export async function undoPinStroke(scope: Scope, id: MaterialId) {
  await syncing.get(scope.binding + ":" + id)?.catch(() => undefined);
  const current = await readPin(scope, id);
  return editPin(scope, current, (pin) => ({ ...pin, draft: pin.draft.slice(0, -1) }));
}

async function replayPin(scope: Scope, id: MaterialId, transport: PinTransport) {
  let pin = await readPin(scope, id);
  const { binding } = scope;
  const connected = () => {
    if (transport.status.kind !== "open")
      throw new Error("Draft saved. Sync will resume when connected.");
  };
  connected();
  if (pin.create) {
    await transport.call("notebooks.create", {
      title: pin.notebook.title,
      paper: pin.notebook.pages[0]!.paper,
      ...pin.create,
      offline: { id, binding },
    });
    connected();
    const result = await transport.call("notebooks.offlineSnapshot", { id });
    if (
      result.binding !== binding ||
      result.notebook.materialId !== id ||
      result.notebook.pages.length !== 1 ||
      result.notebook.pages[0]?.key !== id
    )
      throw new Error("Page changed. Save a recovery copy.");
    pin = await editPin(scope, pin, ({ create: _create, ...current }) => ({
      ...current,
      notebook: result.notebook,
    }));
  }
  for (const stroke of pin.draft) {
    connected();
    await transport.call("notebooks.replayOfflineInk", {
      ...stroke,
      binding,
      materialId: id,
      layout: pin.notebook.layout,
    });
    pin = await editPin(scope, pin, (current) =>
      !current.draft.some((s) => s.id === stroke.id)
        ? current
        : {
            ...current,
            draft: current.draft.filter((s) => s.id !== stroke.id),
            notebook: retainSyncedInk(current.notebook, {
              page: stroke.page,
              color: "purple",
              rects: [],
              strokes: [stroke.stroke],
            }),
          },
    );
  }
  return pin;
}
