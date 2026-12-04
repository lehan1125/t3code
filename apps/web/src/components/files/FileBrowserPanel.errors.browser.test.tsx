import { EnvironmentId, type ProjectEntry } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { toastManager } from "~/components/ui/toast";

const entries: readonly ProjectEntry[] = [
  { path: "first.txt", kind: "file" },
  { path: "second.txt", kind: "file" },
];

vi.mock("./useDirectoryEntries", () => ({
  useDirectoryEntries: () => ({
    entries,
    load: () => Promise.resolve(),
    refresh: () => {},
    revalidate: () => {},
    ready: true,
    error: null,
    isPending: false,
    loadingDirectories: new Set<string>(),
  }),
}));
vi.mock("~/state/queries", () => ({
  useProjectPathSearch: () => ({
    entries: [],
    isPending: false,
    error: null,
    truncated: false,
    refresh() {},
  }),
}));
vi.mock("~/fileContextMenu", () => ({
  useFileContextMenu: () => ({ buildItems: () => [], activate: () => Promise.resolve() }),
}));
vi.mock("~/hooks/useWorkspaceMutationRefresh", () => ({ useWorkspaceMutationRefresh: () => {} }));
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

import FileBrowserPanel from "./FileBrowserPanel";

function findShadowElement<T extends Element>(selector: string): T | null {
  for (const host of document.querySelectorAll("*")) {
    const element = host.shadowRoot?.querySelector<T>(selector);
    if (element) return element;
  }
  return null;
}

describe("file tree errors", () => {
  it("shows a conflicting inline rename error", async () => {
    using toast = vi.spyOn(toastManager, "add");
    await using _screen = await render(
      <FileBrowserPanel
        environmentId={EnvironmentId.make("entry-tree-error")}
        cwd="/repo"
        projectName="repo"
        selectedPath={null}
        selectedPathRevealId={0}
        onOpenFile={() => {}}
        workspaceMutationId={null}
      />,
    );
    await vi.waitFor(() =>
      expect(findShadowElement('[data-item-path="first.txt"]')).not.toBeNull(),
    );
    const row = findShadowElement<HTMLElement>('[data-item-path="first.txt"]')!;
    row.focus();
    await userEvent.keyboard("{F2}");
    await vi.waitFor(() => expect(findShadowElement("input")).not.toBeNull());
    await userEvent.fill(
      page.elementLocator(findShadowElement<HTMLInputElement>("input")!),
      "second.txt",
    );
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: "File operation failed",
          description: '"second.txt" already exists.',
        }),
      ),
    );
  });
});
