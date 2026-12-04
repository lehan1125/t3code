import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import appCss from "~/index.css?inline";

import { render } from "../../../test/render";
import { FilePathBar } from "./FilePathBar";

vi.mock("~/state/filesystem", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const metadata = Atom.family((path: string) =>
    Atom.make(
      AsyncResult.success({
        entries: [
          path === "/repo" || path === "/repo/docs"
            ? { kind: "directory" }
            : path === "/repo/docs/notes.txt"
              ? { kind: "file" }
              : null,
        ],
      }),
    ),
  );
  const canonicalPreview = Atom.make(
    AsyncResult.success({ entries: [{ kind: "file", resolvedPath: "/physical/preview.png" }] }),
  );
  return {
    filesystemEnvironment: {
      getMetadata: ({ input }: { input: { paths: readonly string[]; resolvePath?: boolean } }) =>
        input.resolvePath && input.paths[0] === "/repo/link/../preview.png"
          ? canonicalPreview
          : metadata(input.paths[0]!.replace(/\/+$/, "")),
    },
  };
});

vi.mock("~/state/projects", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const listings = Atom.family((cwd: string) =>
    Atom.make(
      AsyncResult.success({
        truncated: false,
        entries:
          cwd === "/repo"
            ? [{ path: "docs", kind: "directory" }]
            : [{ path: "notes.txt", kind: "file" }],
      }),
    ),
  );
  return {
    projectEnvironment: {
      listEntries: ({ input }: { input: { cwd: string } }) => listings(input.cwd),
    },
  };
});

it("completes directory addresses, opens workspace files, and restores focus after errors", async () => {
  const onOpenFile = vi.fn();
  const onNavigateFolder = vi.fn();
  await using screen = await render(
    <div className="w-96">
      <style>{appCss}</style>
      <FilePathBar
        environmentId={EnvironmentId.make("test")}
        cwd="/repo"
        absolutePath="/repo"
        shortcutEnabled={false}
        onNavigateFolder={onNavigateFolder}
        onOpenFile={onOpenFile}
      >
        <span>Workspace</span>
      </FilePathBar>
    </div>,
  );
  const trigger = screen.getByRole("button", { name: "Enter path" });
  const field = screen.getByRole("combobox", { name: "File or folder path" });
  await trigger.click();
  await expect.element(field).toHaveValue("/repo");
  await field.fill("/repo/do");
  await expect.element(screen.getByRole("option", { name: "docs" })).toBeVisible();
  await userEvent.keyboard("{ArrowDown}{Tab}");
  await expect.element(field).toHaveValue("/repo/docs/");
  await expect.element(screen.getByRole("option", { name: "notes.txt" })).toBeVisible();
  await expect.element(field).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(onNavigateFolder).toHaveBeenCalledWith("docs"));

  await trigger.click();
  await field.fill('"docs/notes.txt"');
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(onOpenFile).toHaveBeenCalledWith("docs/notes.txt"));

  await trigger.click();
  await field.fill("link/../preview.png");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(onOpenFile).toHaveBeenCalledWith("/physical/preview.png"));

  await trigger.click();
  await field.fill("/missing");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Could not find /missing. The path is missing or inaccessible.");
  await expect.element(field).toHaveAttribute("aria-invalid", "true");
  await userEvent.keyboard("{Escape}");
  await expect.element(trigger).toHaveFocus();
});
