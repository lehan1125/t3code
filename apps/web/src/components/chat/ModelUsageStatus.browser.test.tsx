import "~/index.css";

import {
  AuthDiagnosticsReadScope,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  USAGE_CONTRACT_VERSION,
  type ServerProvider,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ModelUsageStatus } from "./ModelUsageStatus";

const state = vi.hoisted(() => ({
  canReadDiagnostics: true,
  summaryRequest: vi.fn(),
  refreshProviders: vi.fn(),
}));

vi.mock(import("~/hooks/useNowMinute"), () => ({ useNowMinute: () => "2026-10-30T12:00" }));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (_environment, scope) =>
    scope === AuthDiagnosticsReadScope && state.canReadDiagnostics,
  readEnvironmentScope: (_environment, scope) =>
    scope === AuthDiagnosticsReadScope && state.canReadDiagnostics,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.refreshProviders) as never,
}));
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const queries = Atom.family((input: string) =>
    Atom.make(() => state.summaryRequest(JSON.parse(input))),
  );
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      usageSummary: ((target: unknown) => queries(JSON.stringify(target))) as never,
    },
  };
});

const environmentId = EnvironmentId.make("model-usage");
const checkedAt = "2026-10-30T11:59:00.000Z";
const gemini = "gemini-4";
const codexModel = "gpt-5.4";
const codex = provider("codex", codexModel, "GPT-5.4");
const antigravity = provider("antigravity", gemini, "Gemini 4");

function provider(driver: string, slug: string, name: string): ServerProvider {
  return {
    driver: ProviderDriverKind.make(driver),
    instanceId: ProviderInstanceId.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", label: "Pro plan" },
    checkedAt,
    models: [{ slug, name, isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
  };
}

function usageFor(input: UsageSummaryInput): UsageSummary {
  const selection = input.modelFilter?.include?.[0];
  if (selection?.model !== gemini) throw new Error("Expected the active Gemini model");
  return {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: checkedAt,
    timeZone: input.timeZone,
    sinceDay: input.sinceDay,
    untilDay: input.untilDay,
    pricing: { status: "fresh", source: "test", fetchedAt: checkedAt, knownModels: 1 },
    scanDurationMs: 2,
    ...(input.modelFilter ? { modelFilter: input.modelFilter } : {}),
    buckets: [
      {
        day: input.untilDay,
        provider: "antigravity",
        model: gemini,
        totals: {
          uncachedInputTokens: 1_500,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          outputTokens: 820,
          reasoningTokens: 0,
        },
        costUsd: 0.72,
        costSource: "modelPriced",
        cacheSavingsUsd: 0,
        records: 4,
        unpricedRecords: 0,
        sessions: 4,
      },
    ],
    sources: [
      {
        fingerprint: {
          hostId: "host",
          provider: "antigravity",
          resolvedHomePath: "/logs",
          volumeId: "test",
        },
        status: "ok",
        scannedFiles: 2,
        skippedFiles: 0,
        malformedRecords: 0,
        distinctSessions: 2,
        message: null,
      },
    ],
  };
}

function setup(canReadDiagnostics: boolean) {
  state.canReadDiagnostics = canReadDiagnostics;
  state.summaryRequest
    .mockReset()
    .mockImplementation(({ input }: { input: UsageSummaryInput }) =>
      AsyncResult.success(usageFor(input)),
    );
  state.refreshProviders.mockReset().mockResolvedValue(AsyncResult.success({ providers: [] }));
}

function codexStatus(used: number, widthPx?: number) {
  const withLimits: ServerProvider = {
    ...codex,
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "primary",
          label: "Session",
          kind: "session",
          usedPercent: used,
          resetsAt: "2026-10-30T13:00:00.000Z",
          windowDurationMins: 300,
        },
        { id: "weekly", label: "Weekly", kind: "weekly", usedPercent: 15 },
        {
          id: "other-model",
          label: "Other model",
          kind: "weekly",
          usedPercent: 100,
          modelIds: ["gpt-5.3"],
        },
      ],
    },
  };
  const node = (
    <ModelUsageStatus
      environmentId={environmentId}
      providerInstanceId={codex.instanceId}
      model={codexModel}
      providers={[withLimits]}
      sources={[]}
      contextWindow={null}
    />
  );
  return widthPx === undefined ? (
    node
  ) : (
    <div className="@container" style={{ width: widthPx }}>
      {node}
    </div>
  );
}

function geminiStatus() {
  return (
    <ModelUsageStatus
      environmentId={environmentId}
      providerInstanceId={antigravity.instanceId}
      model={gemini}
      providers={[antigravity]}
      sources={[]}
      contextWindow={{
        usedTokens: 42_000,
        maxTokens: 100_000,
        usedPercentage: 42,
        remainingPercentage: 58,
        remainingTokens: 58_000,
        updatedAt: checkedAt,
        autoCompactThreshold: 92_000,
      }}
    />
  );
}

it("shows 5h and weekly quotas with per-window tones and collapses to the tighter window at <= 520px", async () => {
  setup(false);
  await using screen = await render(codexStatus(80, 600));
  const warning = screen.getByRole("button", {
    name: "Model usage: Session 20% left · Weekly 85% left",
  });
  await expect.element(warning).toBeVisible();
  expect(warning.element().querySelector(".text-warning-foreground")?.textContent).toBe("20%");
  expect(warning.element().querySelector(".text-error-foreground")).toBeNull();
  await expect.element(screen.getByText("5h")).toBeVisible();
  await expect.element(screen.getByText("wk")).toBeVisible();
  await expect.element(screen.getByText("85%")).toBeVisible();

  await screen.rerender(codexStatus(90, 460));
  const critical = screen.getByRole("button", {
    name: "Model usage: Session 10% left · Weekly 85% left",
  });
  expect(critical.element().querySelector(".text-error-foreground")?.textContent).toBe("10%");
  await expect.element(screen.getByText("10%")).toBeVisible();
  await expect.element(screen.getByText("5h")).not.toBeVisible();
  await expect.element(screen.getByText("wk")).not.toBeVisible();
  await expect.element(screen.getByText("85%")).not.toBeVisible();

  await critical.click();
  await expect.element(page.getByRole("heading", { name: "GPT-5.4" })).toBeVisible();
  await expect.element(page.getByText("Resets in 1h 0m")).toBeVisible();
  await expect.element(page.getByText("85% left")).toBeVisible();
  await expect.element(page.getByText("Other model")).not.toBeInTheDocument();
  expect(state.summaryRequest).not.toHaveBeenCalled();
});

it("does not display context in model usage and lazily reads and refreshes exact model totals", async () => {
  setup(true);
  await using screen = await render(geminiStatus());
  const trigger = screen.getByRole("button", { name: "Model usage", exact: true });
  await expect.element(trigger).toBeVisible();
  expect(state.summaryRequest).not.toHaveBeenCalled();

  await trigger.click();
  await expect.element(page.getByRole("heading", { name: "Gemini 4" })).toBeVisible();
  await expect.element(page.getByText("Antigravity · Pro plan")).toBeVisible();
  await expect
    .element(page.getByText("No quota windows are reported for this model."))
    .toBeVisible();
  await expect.element(page.getByText("Context window")).not.toBeInTheDocument();
  await expect.element(page.getByText("42k of 100k tokens")).not.toBeInTheDocument();
  const recent = page.getByRole("region", { name: "Recent model usage" });
  await expect.element(recent.getByText("2.32K")).toBeVisible();
  await expect.element(recent.getByText("$0.72")).toBeVisible();
  await expect.element(recent.getByText("2", { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "All usage" }))
    .toHaveAttribute("href", "/usage");
  expect(state.summaryRequest).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: expect.objectContaining({
      modelFilter: { include: [{ provider: "antigravity", model: gemini }] },
    }),
  });

  await page.getByRole("button", { name: "Refresh" }).click();
  await vi.waitFor(() => expect(state.summaryRequest).toHaveBeenCalledTimes(2));
  expect(state.refreshProviders).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { refreshUsage: true },
  });
  await userEvent.keyboard("{Escape}");
  await expect
    .element(page.getByRole("region", { name: "Recent model usage" }))
    .not.toBeInTheDocument();
  await expect.element(trigger).toHaveFocus();
});

it("switches the quota meter between Gemini and Claude/GPT buckets", async () => {
  setup(false);
  const meter = (model: string) => (
    <ModelUsageStatus
      environmentId={environmentId}
      providerInstanceId={antigravity.instanceId}
      model={model}
      providers={[
        {
          ...antigravity,
          usageLimits: {
            checkedAt,
            windows: [
              { id: "gemini-5h", label: "Gemini · 5-hour", kind: "session", usedPercent: 100 },
              { id: "3p-5h", label: "Claude/GPT · 5-hour", kind: "session", usedPercent: 0 },
            ],
          },
        },
      ]}
      sources={[]}
      contextWindow={null}
    />
  );
  await using screen = await render(meter(gemini));
  await expect
    .element(screen.getByRole("button", { name: "Model usage: Gemini · 5-hour 0% left" }))
    .toBeVisible();
  await screen.rerender(meter("claude-opus-5-5"));
  await screen.getByRole("button", { name: "Model usage: Claude/GPT · 5-hour 100% left" }).click();
  await expect.element(page.getByText("Claude/GPT · 5-hour")).toBeVisible();
  await expect.element(page.getByText("Gemini · 5-hour")).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await screen.rerender(meter("unknown-model"));
  await expect
    .element(screen.getByRole("button", { name: "Model usage", exact: true }))
    .toBeVisible();
});
