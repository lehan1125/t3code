import "~/index.css";

import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerContextStatus } from "./ComposerContextStatus";

const UPDATED_AT = "2026-10-30T11:59:00.000Z";

function makeContext(overrides: Partial<ContextWindowSnapshot> = {}): ContextWindowSnapshot {
  return {
    usedTokens: 42_000,
    maxTokens: 200_000,
    usedPercentage: 21,
    remainingPercentage: 79,
    remainingTokens: 158_000,
    updatedAt: UPDATED_AT,
    autoCompactThreshold: 180_000,
    compactsAutomatically: true,
    ...overrides,
  };
}

it("renders nothing when context or remaining percentage is unavailable", async () => {
  await using screen = await render(
    <ComposerContextStatus context={null} modelName="GPT-5.4" size="sm" />,
    { router: false }, // Standalone composer control does not render links.
  );
  expect(screen.container.querySelector('[data-composer-context-status="true"]')).toBeNull();

  await screen.rerender(
    <ComposerContextStatus
      context={makeContext({ maxTokens: null, remainingPercentage: null, usedPercentage: null })}
      modelName="GPT-5.4"
      size="sm"
    />,
  );
  expect(screen.container.querySelector('[data-composer-context-status="true"]')).toBeNull();
});

it("applies normal, warning, and error tones and opens the details popover with token breakdown", async () => {
  await using screen = await render(
    <ComposerContextStatus context={makeContext()} modelName="Claude Sonnet 4.5" size="sm" />,
    { router: false }, // Standalone composer control does not render links.
  );
  const trigger = screen.getByRole("button", {
    name: "Context window: 79% left (42k of 200k tokens)",
  });
  await expect.element(trigger).toBeVisible();
  expect(trigger.element().textContent).toBe("79%");
  expect(trigger.element().className).toContain("text-muted-foreground");

  await trigger.click();
  await expect.element(page.getByRole("heading", { name: "Context window" })).toBeVisible();
  await expect.element(page.getByText("79% left")).toBeVisible();
  await expect
    .element(page.getByRole("meter", { name: "Context window remaining" }))
    .toHaveAttribute("aria-valuenow", "79");
  await expect.element(page.getByText("42k", { exact: true })).toBeVisible();
  await expect.element(page.getByText("158k", { exact: true })).toBeVisible();
  await expect.element(page.getByText("200k", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/compacts automatically at/i)).toBeVisible();
  await expect.element(page.getByText("Claude Sonnet 4.5")).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect
    .element(page.getByRole("heading", { name: "Context window" }))
    .not.toBeInTheDocument();

  await screen.rerender(
    <ComposerContextStatus
      context={makeContext({
        usedTokens: 160_000,
        remainingTokens: 40_000,
        usedPercentage: 80,
        remainingPercentage: 20,
      })}
      modelName="Claude Sonnet 4.5"
      size="xs"
    />,
  );
  const warningTrigger = screen.getByRole("button", {
    name: "Context window: 20% left (160k of 200k tokens)",
  });
  expect(warningTrigger.element().className).toContain("bg-warning-surface");
  expect(warningTrigger.element().className).toContain("text-warning-foreground");

  await screen.rerender(
    <ComposerContextStatus
      context={makeContext({
        usedTokens: 180_000,
        remainingTokens: 20_000,
        usedPercentage: 90,
        remainingPercentage: null,
      })}
      modelName="Claude Sonnet 4.5"
      size="xs"
    />,
  );
  const criticalTrigger = screen.getByRole("button", {
    name: "Context window: 10% left (180k of 200k tokens)",
  });
  expect(criticalTrigger.element().className).toContain("bg-error-surface");
  expect(criticalTrigger.element().className).toContain("text-error-foreground");
});

it("closes the popover when hidden becomes true and does not reopen when unhidden", async () => {
  await using screen = await render(
    <ComposerContextStatus context={makeContext()} modelName="GPT-5.4" size="sm" hidden={false} />,
    { router: false }, // Standalone composer control does not render links.
  );
  await screen
    .getByRole("button", { name: "Context window: 79% left (42k of 200k tokens)" })
    .click();
  await expect.element(page.getByRole("heading", { name: "Context window" })).toBeVisible();

  await screen.rerender(
    <ComposerContextStatus context={makeContext()} modelName="GPT-5.4" size="sm" hidden />,
  );
  await expect
    .element(page.getByRole("heading", { name: "Context window" }))
    .not.toBeInTheDocument();

  await screen.rerender(
    <ComposerContextStatus context={makeContext()} modelName="GPT-5.4" size="sm" hidden={false} />,
  );
  await expect
    .element(page.getByRole("heading", { name: "Context window" }))
    .not.toBeInTheDocument();
});

it("does not reopen the popover when context temporarily becomes unavailable and returns", async () => {
  await using screen = await render(
    <ComposerContextStatus context={makeContext()} modelName="GPT-5.4" size="sm" />,
    { router: false }, // Standalone composer control does not render links.
  );
  await screen
    .getByRole("button", { name: "Context window: 79% left (42k of 200k tokens)" })
    .click();
  await expect.element(page.getByRole("heading", { name: "Context window" })).toBeVisible();

  await screen.rerender(<ComposerContextStatus context={null} modelName="GPT-5.4" size="sm" />);
  await expect
    .element(page.getByRole("heading", { name: "Context window" }))
    .not.toBeInTheDocument();

  await screen.rerender(
    <ComposerContextStatus context={makeContext()} modelName="GPT-5.4" size="sm" />,
  );
  await expect
    .element(page.getByRole("heading", { name: "Context window" }))
    .not.toBeInTheDocument();
});
