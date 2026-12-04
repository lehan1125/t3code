import { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import appCss from "~/index.css?inline";

const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  metadata: vi.fn(),
  onMutation: vi.fn(),
  lock: vi.fn(() => () => {}),
}));

vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: ((_registry: unknown, _command: unknown, request: unknown) =>
    state.mutate(request)) as never,
  executeAtomQuery: (() => state.metadata()) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make({ environment: { capabilities: { workspaceEntryMutations: true } } });
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => config) as never },
  };
});
vi.mock(import("./fileSaveSessions"), async (original) => ({
  ...(await original()),
  flushFileSaveSessions: async () => [],
  lockFileSaveSessions: state.lock,
  unsavedFilePaths: () => [],
}));
vi.mock(import("./workspaceFileTransfers"), () => ({
  useWorkspaceFileTransfers: () => ({ uploadFiles: vi.fn(), download: vi.fn() }),
}));

import { useFileEntryActions } from "./FileEntryActions";

const environmentId = EnvironmentId.make("entry-actions-test");

function TestActions() {
  const actions = useFileEntryActions({
    environmentId,
    cwd: "/repo",
    hostFolder: false,
    refresh() {},
    onEntryMutation: state.onMutation,
  });
  return (
    <>
      <button type="button" onClick={() => actions.openDelete("readme", false)}>
        Delete file
      </button>
      <button type="button" onClick={() => actions.openDelete("docs", true)}>
        Delete directory
      </button>
      {actions.controls}
    </>
  );
}

describe("file entry deletion", () => {
  it("sends the kind named in each confirmation to the server", async () => {
    state.mutate.mockReset().mockResolvedValue(AsyncResult.success({ relativePath: "readme" }));
    state.onMutation.mockReset();
    state.lock.mockClear();
    state.metadata.mockResolvedValue(
      AsyncResult.success({
        entries: [{ kind: "file", resolvedPath: "/repo/real/readme", symbolicLink: false }],
      }),
    );
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    using _style = { [Symbol.dispose]: () => style.remove() };
    await using screen = await render(<TestActions />);

    await userEvent.click(screen.getByRole("button", { name: "Delete file" }));
    await expect.element(page.getByRole("heading", { name: "Delete readme?" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Delete", exact: true }));
    await vi.waitFor(() =>
      expect(state.mutate).toHaveBeenLastCalledWith({
        environmentId,
        input: { cwd: "/repo", operation: "delete", relativePath: "readme", entryKind: "file" },
      }),
    );
    expect(state.lock).toHaveBeenLastCalledWith(
      environmentId,
      "/repo",
      ["readme"],
      "/repo/real/readme",
    );
    expect(state.onMutation).toHaveBeenLastCalledWith({
      operation: "delete",
      relativePath: "readme",
      resolvedPath: "/repo/real/readme",
    });

    state.metadata.mockResolvedValue(
      AsyncResult.success({
        entries: [{ kind: "directory", resolvedPath: "/repo/real/docs", symbolicLink: true }],
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete directory" }));
    await expect.element(page.getByRole("heading", { name: "Delete docs?" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Delete", exact: true }));
    await vi.waitFor(() =>
      expect(state.mutate).toHaveBeenLastCalledWith({
        environmentId,
        input: { cwd: "/repo", operation: "delete", relativePath: "docs", entryKind: "directory" },
      }),
    );
    expect(state.lock).toHaveBeenLastCalledWith(environmentId, "/repo", ["docs"], undefined);
    expect(state.onMutation).toHaveBeenLastCalledWith({
      operation: "delete",
      relativePath: "docs",
    });
  });
});
