import "~/index.css";

import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { WorkspaceMoveConfirmation } from "./WorkspaceMoveConfirmation";

it.each(["/worktrees/other", "/repo"])("asks before moving to %s", async (destination) => {
  await page.viewport(768, 768);
  const confirm = vi.fn();
  function Example() {
    const [pending, setPending] = useState<string | null>(null);
    return (
      <>
        <button onClick={() => setPending(destination)}>Change branch</button>
        <WorkspaceMoveConfirmation
          destination={pending}
          onCancel={() => setPending(null)}
          onConfirm={() => {
            setPending(null);
            confirm(pending);
          }}
        />
      </>
    );
  }

  await using _screen = await render(<Example />, { router: false });
  const branch = page.getByRole("button", { name: "Change branch" });
  await branch.click();
  const dialog = page.getByRole("alertdialog", { name: "Move this thread to another workspace?" });
  await expect.element(dialog).toBeVisible();
  expect(dialog.element().textContent).toContain(destination);
  expect(confirm).not.toHaveBeenCalled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
  await branch.click();
  await dialog.getByRole("button", { name: "Move thread" }).click();
  expect(confirm).toHaveBeenCalledExactlyOnceWith(destination);
});
