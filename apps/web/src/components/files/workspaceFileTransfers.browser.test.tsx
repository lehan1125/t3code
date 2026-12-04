import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { ToastProvider, toastManager } from "~/components/ui/toast";
import { render } from "../../../test/render";
import { useWorkspaceFileTransfers } from "./workspaceFileTransfers";

const mintUrl = vi.hoisted(() => vi.fn());
vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  executeAtomQuery: ((_registry: unknown, asset: unknown, options: unknown) =>
    mintUrl(asset, options)) as never,
}));
vi.mock(import("~/state/assets"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    assetEnvironment: {
      ...actual.assetEnvironment,
      createUrl: ((target: unknown) => target) as never,
    },
  };
});
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readPreparedConnection: (() => ({ httpBaseUrl: "https://files.test" })) as never,
}));

const environmentId = EnvironmentId.make("workspace-download");
const threadId = ThreadId.make("thread");

function DownloadButton({ draft }: { readonly draft: boolean }) {
  const { download } = useWorkspaceFileTransfers(
    {
      environmentId,
      cwd: "/workspace",
      threadRef: { environmentId, threadId },
      draft,
      refresh: () => {},
    },
    async () => {},
  );
  return (
    <button type="button" onClick={() => void download("nested/example.txt")}>
      Download
    </button>
  );
}

it.each([false, true])(
  "streams files from a freshly signed download URL (draft: %s)",
  async (draft) => {
    mintUrl.mockReset();
    const mint = Promise.withResolvers<ReturnType<typeof AsyncResult.success>>();
    mintUrl.mockReturnValue(mint.promise);
    await using screen = await render(
      <ToastProvider>
        <DownloadButton draft={draft} />
      </ToastProvider>,
    );
    const url = "https://files.test/api/assets/token/example.txt";
    const originalFetch = globalThis.fetch;
    const fetchFile = vi.fn<typeof fetch>().mockResolvedValue(new Response("file body"));
    using _fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, options) =>
        input === url ? fetchFile(input, options) : originalFetch(input, options),
      );
    using click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe("example.txt");
      expect(this.href).toMatch(/^blob:/);
    });
    await screen.getByRole("button", { name: "Download", exact: true }).click();
    await expect.element(page.getByText("Preparing download… example.txt")).toBeVisible();

    expect(mintUrl).toHaveBeenCalledExactlyOnceWith(
      {
        environmentId,
        input: {
          resource: draft
            ? {
                _tag: "draft-workspace-file",
                cwd: "/workspace",
                path: "/workspace/nested/example.txt",
                disposition: "attachment",
              }
            : {
                _tag: "media-file",
                threadId,
                path: "/workspace/nested/example.txt",
                disposition: "attachment",
              },
        },
      },
      expect.objectContaining({ signal: expect.any(AbortSignal), refresh: true }),
    );
    expect(fetchFile).not.toHaveBeenCalled();

    mint.resolve(AsyncResult.success({ relativeUrl: "/api/assets/token/example.txt" }));
    await expect.element(page.getByText("Download complete")).toBeVisible();
    expect(fetchFile).toHaveBeenCalledExactlyOnceWith(url, {
      signal: mintUrl.mock.calls[0]?.[1].signal,
    });
    expect(click).toHaveBeenCalledOnce();
    toastManager.close();
  },
);
