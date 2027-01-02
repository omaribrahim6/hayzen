import { auditNoticeStatus, getUniversity, type AuditNotice } from "@hayzen/core";
import type { UniversityId } from "@hayzen/contracts";
import { AlertCircle, ExternalLink } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "~/components/ui/alert";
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
import { connectionOf } from "~/lib/connections";
import { openExternal } from "~/lib/external";
import { errorMessage } from "~/rpc/client";
import { useHayzen } from "~/state/store";

/** One paragraph of a notice, with the link it mentions, if any. */
function NoticeParagraph({ text, links }: Pick<AuditNotice, "text" | "links">) {
  const link = links?.find(({ label }) => text.includes(label));
  if (!link) return text;
  const at = text.indexOf(link.label);
  return (
    <>
      {text.slice(0, at)}
      <a
        href={link.url}
        target="_blank"
        rel="noreferrer noopener"
        className="break-words underline underline-offset-2"
      >
        {link.label}
      </a>
      {text.slice(at + link.label.length)}
    </>
  );
}

/**
 * Some schools open the degree audit only after the student accepts a notice. Shows that notice word
 * for word and records the student's agreement; the server never opens the audit without it.
 */
export function AuditNoticeControl({ universityId }: { readonly universityId: UniversityId }) {
  const { settings, semester, updateSettings, syncAll, syncing, mode } = useHayzen();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uni = getUniversity(universityId);
  const status = auditNoticeStatus(uni, settings?.acceptedAuditNotice);
  if (!status || !settings || mode !== "live") return null;
  const { notice, agreed } = status;
  const canSync =
    settings.universityId === universityId &&
    connectionOf(semester?.connections, "banner_sis")?.state === "connected";

  const agree = async () => {
    setSaving(true);
    setError(null);
    try {
      await updateSettings({
        acceptedAuditNotice: {
          universityId,
          text: notice.text,
          acceptedAt: new Date().toISOString(),
        },
      });
    } catch (e) {
      setError(errorMessage(e));
      return;
    } finally {
      setSaving(false);
    }
    setOpen(false);
    // A failed sync is reported on the platform's own row.
    if (canSync) await syncAll({ fresh: true }).catch(() => undefined);
  };

  const turnOff = async () => {
    setSaving(true);
    setError(null);
    try {
      await updateSettings({ acceptedAuditNotice: null });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  if (agreed)
    return (
      <span className="flex flex-col items-end gap-1">
        <Button
          size="xs"
          variant="ghost"
          aria-label="Turn off degree audit sync"
          disabled={saving || syncing}
          onClick={() => void turnOff()}
        >
          Turn off
        </Button>
        {error && <span className="text-xs text-destructive-foreground">{error}</span>}
      </span>
    );

  return (
    <>
      <Button size="xs" disabled={syncing} onClick={() => setOpen(true)}>
        Review notice
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{uni.shortName} asks you to accept this notice</DialogTitle>
            <DialogDescription>
              {uni.portalName} shows it before it opens your degree audit.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <blockquote className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/40 px-3.5 py-3 text-sm leading-relaxed text-foreground">
              {notice.text.split("\n").map((paragraph) => (
                <p key={paragraph}>
                  <NoticeParagraph text={paragraph} links={notice.links ?? []} />
                </p>
              ))}
            </blockquote>
            <p className="text-sm leading-relaxed text-muted-foreground">
              If you agree, Hayzen presses “{notice.buttonLabel}” for you each time it syncs your
              degree audit. You can turn this off at any time.
            </p>
            {error && (
              <Alert variant="error" size="compact">
                <AlertCircle />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </DialogPanel>
          <DialogFooter className="flex-wrap justify-between gap-2">
            <Button variant="ghost" onClick={() => openExternal(uni.portalUrl)}>
              <ExternalLink />
              Open {uni.portalName}
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>
                Not now
              </Button>
              <Button disabled={saving || syncing} onClick={() => void agree()}>
                {canSync ? "Agree & sync" : "Agree"}
              </Button>
            </div>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
