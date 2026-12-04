import { isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

import { toastManager } from "~/components/ui/toast";
import { downloadWithProgress, fetchWorkspaceDownload } from "./downloadWithProgress";

vi.mock(import("~/components/ui/toast"), () => ({
  toastManager: { add: vi.fn(), update: vi.fn() } as never,
}));

function setup() {
  vi.mocked(toastManager.add).mockReset().mockReturnValue("download");
  vi.mocked(toastManager.update).mockReset();
}

function descriptionOf(update: Parameters<typeof toastManager.update>[1] | undefined) {
  return typeof update === "function" ? undefined : update?.description;
}

function textOf(node: ReactNode): string {
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return typeof node === "string" ? node : "";
}

it("opens before URL resolution and streams typed chunks with throttled progress", async () => {
  setup();
  const url = Promise.withResolvers<string>();
  const reached = Promise.withResolvers<void>();
  const { readable, writable } = new TransformStream<Uint8Array>();
  const writer = writable.getWriter();
  const response = new Response(readable, {
    headers: {
      "Content-Type": "text/plain",
      "Content-Length": "6",
      "Content-Encoding": "identity",
    },
  });
  using fetchFile = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
  using blobReader = vi.spyOn(response, "blob");
  using time = vi.spyOn(performance, "now").mockReturnValue(0);
  using createUrl = vi.spyOn(URL, "createObjectURL");
  const click = vi.fn();
  vi.stubGlobal("document", { createElement: () => ({ click }) });
  vi.mocked(toastManager.update).mockImplementation((_id, update) => {
    if (textOf(descriptionOf(update)).includes("66%")) reached.resolve();
  });
  try {
    const done = downloadWithProgress("example.txt", async (signal) =>
      fetchWorkspaceDownload(await url.promise, signal),
    );
    expect(toastManager.add).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "loading",
        title: "Preparing download… example.txt",
      }),
    );
    expect(fetchFile).not.toHaveBeenCalled();
    url.resolve("https://files.test/example.txt");

    time.mockReturnValue(100);
    await writer.write(new Uint8Array([65, 66]));
    expect(textOf(descriptionOf(vi.mocked(toastManager.update).mock.calls[0]?.[1]))).toContain(
      "2 B of 6 B · 33%",
    );
    time.mockReturnValue(120);
    await writer.write(new Uint8Array([67]));
    expect(toastManager.update).toHaveBeenCalledTimes(1);
    time.mockReturnValue(260);
    await writer.write(new Uint8Array([68]));
    await reached.promise;
    await writer.write(new Uint8Array([69, 70]));
    await writer.close();
    await done;

    expect(toastManager.update).toHaveBeenCalledTimes(3);
    expect(toastManager.update).toHaveBeenLastCalledWith(
      "download",
      expect.objectContaining({
        type: "success",
        title: "Download complete",
      }),
    );
    const downloaded = createUrl.mock.calls[0]?.[0] as Blob;
    expect(await downloaded.text()).toBe("ABCDEF");
    expect(downloaded.type).toBe("text/plain");
    expect(blobReader).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledOnce();
    const objectUrl = createUrl.mock.results[0]?.value;
    URL.revokeObjectURL(objectUrl);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  {},
  { "Content-Length": "1", "Content-Encoding": "gzip" },
  { "Content-Length": "4", "Content-Encoding": "" },
])("renders transferred bytes and speed for untrustworthy lengths %j", async (headers) => {
  setup();
  const { readable, writable } = new TransformStream<Uint8Array>();
  const writer = writable.getWriter();
  const done = downloadWithProgress("example.txt", async () => new Response(readable, { headers }));
  await writer.write(new Uint8Array([65, 66]));
  const description = descriptionOf(vi.mocked(toastManager.update).mock.calls[0]?.[1]);
  expect(description).toMatch(/^2 B downloaded · .+\/s$/);
  await writer.abort(new Error("stream interrupted"));
  await done;
  expect(toastManager.update).toHaveBeenLastCalledWith(
    "download",
    expect.objectContaining({
      type: "error",
      description: "stream interrupted",
    }),
  );
});

it.each(["button", "close"] as const)("aborts a pending fetch on toast %s", async (action) => {
  setup();
  const started = Promise.withResolvers<AbortSignal>();
  using fetchFile = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, options) => {
    const signal = options?.signal;
    if (!signal) throw new Error("Missing download signal");
    started.resolve(signal);
    return new Promise((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
    );
  });
  const done = downloadWithProgress("example.txt", (signal) =>
    fetchWorkspaceDownload("https://files.test/example.txt", signal),
  );
  const signal = await started.promise;
  const options = vi.mocked(toastManager.add).mock.calls[0]?.[0];
  if (action === "button") options?.data?.secondaryActionProps?.onClick?.({} as never);
  else options?.onClose?.();
  await done;

  expect(signal.aborted).toBe(true);
  expect(fetchFile).toHaveBeenCalledOnce();
  expect(toastManager.update).toHaveBeenCalledExactlyOnceWith(
    "download",
    expect.objectContaining({
      type: "info",
      title: "Download canceled",
    }),
  );
});

it("reads a blob if the response has no body and reports an HTTP error on the same toast", async () => {
  setup();
  const response = new Response(null);
  using blobReader = vi.spyOn(response, "blob").mockRejectedValue(new Error("Blob failed"));
  await downloadWithProgress("example.txt", async () => response);
  expect(blobReader).toHaveBeenCalledOnce();
  expect(toastManager.update).toHaveBeenLastCalledWith(
    "download",
    expect.objectContaining({
      type: "error",
      description: "Blob failed",
    }),
  );

  using fetchFile = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(null, { status: 403 }));
  await downloadWithProgress("example.txt", (signal) =>
    fetchWorkspaceDownload("/example.txt", signal),
  );
  expect(fetchFile).toHaveBeenCalledOnce();
  expect(toastManager.update).toHaveBeenLastCalledWith(
    "download",
    expect.objectContaining({
      type: "error",
      description: "The file could not be loaded. Try again.",
    }),
  );
});
