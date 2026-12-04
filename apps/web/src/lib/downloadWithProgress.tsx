import { msg } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { formatBytes } from "./formatBytes";

const PROGRESS_INTERVAL_MS = 150;
const MS_PER_SECOND = 1_000;
const DOWNLOAD_URL_LIFETIME_MS = 30_000;

function responseLength(response: Response): number | null {
  const encoding = response.headers.get("content-encoding")?.trim().toLowerCase();
  if (encoding !== undefined && encoding !== "identity") return null;
  const header = response.headers.get("content-length");
  if (header === null || !/^\d+$/.test(header)) return null;
  const length = Number(header);
  return Number.isSafeInteger(length) && length > 0 ? length : null;
}

async function streamDownload(
  response: Response,
  onProgress: (received: number, total: number | null, bytesPerSecond: number) => void,
): Promise<Blob> {
  if (!response.body) return response.blob();

  const reader = response.body.getReader();
  const total = responseLength(response);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const start = performance.now();
  let lastUpdate = start - PROGRESS_INTERVAL_MS;
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      const now = performance.now();
      if (now - lastUpdate >= PROGRESS_INTERVAL_MS) {
        lastUpdate = now;
        onProgress(received, total, (received * MS_PER_SECOND) / Math.max(1, now - start));
      }
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
}

function progressDescription(received: number, total: number | null, bytesPerSecond: number) {
  const bytes = formatBytes(received);
  const speed = formatBytes(bytesPerSecond);
  if (total === null || received > total) {
    return m(msg("{bytes} downloaded · {speed}/s", { bytes, speed }));
  }
  const percent = Math.floor((received / total) * 100);
  return (
    <span className="block space-y-1">
      <span>
        {m(
          msg("{bytes} of {total} · {percent}% · {speed}/s", {
            bytes,
            total: formatBytes(total),
            percent,
            speed,
          }),
        )}
      </span>
      <span aria-hidden className="block h-0.5 overflow-hidden rounded-full bg-muted-foreground/25">
        <span className="block h-full rounded-full bg-info" style={{ width: `${percent}%` }} />
      </span>
    </span>
  );
}

function saveBlob(blob: Blob, name: string) {
  // Blob URLs keep Electron's custom app scheme from opening the download in an external browser.
  const url = URL.createObjectURL(blob);
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
}

export async function fetchWorkspaceDownload(url: string | null, signal: AbortSignal) {
  if (!url) throw new Error(m(msg("Reconnect to the environment and try again.")));
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(m(msg("The file could not be loaded. Try again.")));
  return response;
}

export async function downloadWithProgress(
  name: string,
  load: (signal: AbortSignal) => Promise<Response | Blob>,
): Promise<void> {
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  const toastId = toastManager.add({
    type: "loading",
    title: m(msg("Preparing download… {name}", { name })),
    data: { secondaryActionProps: { children: m(msg("Cancel")), onClick: cancel } },
    onClose: cancel,
  });
  const finish = (type: "success" | "info" | "error", title: string, description = name) =>
    toastManager.update(toastId, { type, title, description, data: {}, onClose: undefined });
  signal.addEventListener("abort", () => finish("info", m(msg("Download canceled"))), {
    once: true,
  });

  try {
    const source = await load(signal);
    signal.throwIfAborted();
    const blob =
      source instanceof Blob
        ? source
        : await streamDownload(source, (received, total, speed) => {
            if (!signal.aborted) {
              toastManager.update(toastId, {
                title: m(msg("Downloading {name}", { name })),
                description: progressDescription(received, total, speed),
              });
            }
          });
    signal.throwIfAborted();
    saveBlob(blob, name);
    finish("success", m(msg("Download complete")));
  } catch (error) {
    if (!signal.aborted) {
      finish(
        "error",
        m(msg("Download failed: {name}", { name })),
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
