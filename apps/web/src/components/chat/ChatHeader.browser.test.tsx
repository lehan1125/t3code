import "~/index.css";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type HostResourcesSnapshot,
  type ServerProvider,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { resolveServerLoadSummary } from "./ServerStatus.logic";
import type { ServerStatusData } from "./ServerStatus";

const TOTAL_MEMORY_BYTES = 16 * 1024 ** 3;
const CHECKED_AT = "2026-10-30T11:59:00.000Z";
const DEFAULT_SNAPSHOT: HostResourcesSnapshot = {
  sampledAt: 1_700_000_000_000,
  cpuUtilization: 0.42,
  cpuCount: 8,
  totalMemoryBytes: TOTAL_MEMORY_BYTES,
  availableMemoryBytes: Math.round(TOTAL_MEMORY_BYTES * 0.38),
};

const persisted = vi.hoisted(() => ({ title: "" }));
const openMenu = vi.hoisted(() => vi.fn());
const testState = vi.hoisted(() => ({
  canReadServer: true,
  snapshot: null as HostResourcesSnapshot | null,
  serverError: null as string | null,
  hostname: "dev-box" as string | null,
  useServerStatusCalls: vi.fn(),
  refreshServer: vi.fn(),
}));

vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: (_env, scope) =>
    scope === AuthOrchestrationReadScope
      ? testState.canReadServer
      : scope === AuthOrchestrationOperateScope,
  readEnvironmentScope: (_env, scope) => scope === AuthOrchestrationOperateScope,
}));
vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() =>
    async ({ input }: { input: { title: string } }) => {
      persisted.title = input.title;
      return { _tag: "Success" };
    }) as never,
}));
vi.mock(import("~/hooks/useThreadActionMenu"), () => ({
  useThreadActionMenu: () => ({ openMenu, closeMenu: () => {}, readMenu: () => null }),
}));
vi.mock(import("~/hooks/useNowMinute"), () => ({ useNowMinute: () => "2026-10-30T12:00" }));
vi.mock(import("./ServerStatus"), async (importOriginal) => ({
  ...(await importOriginal()),
  useServerStatusData: (environmentId: EnvironmentId, fastRefresh: boolean): ServerStatusData => {
    testState.useServerStatusCalls(environmentId, fastRefresh);
    const snapshot = testState.snapshot;
    return {
      snapshot,
      error: testState.serverError,
      config: testState.hostname
        ? ({
            hostname: testState.hostname,
            environment: {
              label: "Local",
              platform: { os: "linux", arch: "x64" },
              serverVersion: "0.1.13",
            },
          } as ServerStatusData["config"])
        : null,
      summary: resolveServerLoadSummary(snapshot),
      hasErrorWithoutData: Boolean(testState.serverError && !snapshot),
      refresh: testState.refreshServer,
    };
  },
}));

import { render, stubGlobal } from "../../../test/render";
import { ChatHeader } from "./ChatHeader";

function setupServer(options?: {
  readonly canReadServer?: boolean;
  readonly snapshot?: HostResourcesSnapshot | null;
  readonly error?: string | null;
}) {
  testState.canReadServer = options?.canReadServer ?? true;
  testState.snapshot = options?.snapshot === undefined ? DEFAULT_SNAPSHOT : options.snapshot;
  testState.serverError = options?.error ?? null;
  testState.hostname = "dev-box";
  testState.useServerStatusCalls.mockReset();
  testState.refreshServer.mockReset();
}

function codexProvider(
  sessionUsedPercent: number,
  options?: { readonly unavailable?: boolean },
): ServerProvider {
  return {
    driver: ProviderDriverKind.make("codex"),
    instanceId: ProviderInstanceId.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", label: "Pro" },
    checkedAt: CHECKED_AT,
    models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
    usageLimits: options?.unavailable
      ? { checkedAt: CHECKED_AT, windows: [], unavailable: { reason: "probeFailed" } }
      : {
          checkedAt: CHECKED_AT,
          windows: [
            { id: "primary", label: "Session", kind: "session", usedPercent: sessionUsedPercent },
            { id: "weekly", label: "Weekly", kind: "weekly", usedPercent: 15 },
          ],
        },
  };
}

function header(
  title: string,
  options?: {
    readonly serverStatusVisible?: boolean;
    readonly containerWidth?: number;
    readonly sessionUsedPercent?: number;
    readonly usageUnavailable?: boolean;
  },
) {
  const provider =
    options?.sessionUsedPercent === undefined && !options?.usageUnavailable
      ? null
      : codexProvider(
          options?.sessionUsedPercent ?? 0,
          options?.usageUnavailable ? { unavailable: true } : undefined,
        );
  const content = (
    <ChatHeader
      activeThreadEnvironmentId={EnvironmentId.make("environment")}
      activeThreadId={ThreadId.make("thread")}
      activeThreadTitle={title}
      isServerThread
      activeProject={null}
      parentThreadLink={null}
      onOpenThread={() => {}}
      rightPanelOpen={false}
      serverStatusVisible={options?.serverStatusVisible ?? false}
      modelUsage={{
        providerInstanceId: provider?.instanceId ?? null,
        model: provider ? "gpt-5.4" : null,
        providers: provider ? [provider] : [],
        sources: [],
        contextWindow: null,
      }}
      onNewThreadInProject={() => {}}
    />
  );
  return (
    <>
      {options?.containerWidth === undefined ? (
        content
      ) : (
        <div className="flex" style={{ width: options.containerWidth }}>
          {content}
        </div>
      )}
      <div tabIndex={0}>Outside rename</div>
    </>
  );
}

it("mounts model usage before server status only while status is visible and honors server read scope", async () => {
  setupServer();
  await using screen = await render(header("New thread", { serverStatusVisible: false }));
  await expect.element(screen.getByRole("button", { name: "Model usage" })).not.toBeInTheDocument();
  expect(testState.useServerStatusCalls).not.toHaveBeenCalled();

  await screen.rerender(header("New thread", { serverStatusVisible: true, containerWidth: 640 }));
  const usageButton = screen.getByRole("button", { name: "Model usage" });
  const serverButton = screen.getByRole("button", {
    name: "Server status: CPU 42%, memory 62%",
  });
  await expect.element(usageButton).toBeVisible();
  await expect.element(serverButton).toBeVisible();
  expect(serverButton.element().textContent).toBe("Memory 62%");
  expect(
    usageButton.element().compareDocumentPosition(serverButton.element()) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeGreaterThan(0);

  await screen.rerender(header("New thread", { serverStatusVisible: false }));
  await expect.element(screen.getByRole("button", { name: "Model usage" })).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Server status: CPU 42%, memory 62%" }))
    .not.toBeInTheDocument();
});

it("shows hot CPU beside memory on the server trigger and hides server controls without read scope", async () => {
  setupServer({
    snapshot: {
      ...DEFAULT_SNAPSHOT,
      cpuUtilization: 0.96,
      availableMemoryBytes: Math.round(TOTAL_MEMORY_BYTES * 0.13),
    },
  });
  await using screen = await render(
    header("New thread", { serverStatusVisible: true, containerWidth: 640 }),
  );
  const serverButton = screen.getByRole("button", {
    name: "Server status: CPU 96%, memory 87%",
  });
  await expect.element(serverButton).toBeVisible();
  expect(serverButton.element().textContent).toContain("96%");
  expect(serverButton.element().textContent).toContain("87%");
  expect(serverButton.element().querySelector(".text-error-foreground")?.textContent).toBe(
    "CPU 96%",
  );

  setupServer({ canReadServer: false });
  await screen.rerender(header("New thread", { serverStatusVisible: true, containerWidth: 640 }));
  await expect
    .element(screen.getByRole("button", { name: /Server status/ }))
    .not.toBeInTheDocument();
  expect(testState.useServerStatusCalls).not.toHaveBeenCalled();
});

it("collapses into the ellipsis menu at <= 400px with alert accessibility, unmounts popovers across breakpoint, and distinguishes unavailable limits", async () => {
  setupServer();
  await using screen = await render(
    header("New thread", {
      serverStatusVisible: true,
      containerWidth: 380,
      sessionUsedPercent: 80,
    }),
  );

  const menuButton = screen.getByRole("button", { name: "Status menu: attention needed" });
  await expect.element(menuButton).toBeVisible();
  expect(menuButton.element().querySelector('[data-status-alert="warning"]')).not.toBeNull();
  await expect
    .element(screen.getByRole("button", { name: /Server status:/, includeHidden: true }))
    .not.toBeInTheDocument();

  await menuButton.click();
  await expect.element(page.getByRole("button", { name: /GPT-5\.4/ })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "dev-box: memory 62%" })).toBeVisible();

  await page.getByRole("button", { name: /GPT-5\.4/ }).click();
  await expect.element(page.getByRole("heading", { name: "GPT-5.4" })).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect.element(page.getByRole("button", { name: "dev-box: memory 62%" })).toBeVisible();

  await page.getByRole("button", { name: "dev-box: memory 62%" }).click();
  expect(testState.refreshServer).toHaveBeenCalledOnce();
  await expect.element(page.getByRole("heading", { name: "Server status" })).toBeVisible();

  // Expanding past the collapse breakpoint unmounts the collapsed popover cleanly.
  await screen.rerender(
    header("New thread", {
      serverStatusVisible: true,
      containerWidth: 640,
      sessionUsedPercent: 80,
    }),
  );
  await expect
    .element(page.getByRole("heading", { name: "Server status" }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Server status: CPU 42%, memory 62%" }))
    .toBeVisible();

  setupServer({ error: "Connection lost", snapshot: null });
  await screen.rerender(
    header("New thread", {
      serverStatusVisible: true,
      containerWidth: 380,
      usageUnavailable: true,
    }),
  );
  const alertMenuButton = screen.getByRole("button", { name: "Status menu: alert" });
  await expect.element(alertMenuButton).toBeVisible();
  expect(alertMenuButton.element().querySelector('[data-status-alert="error"]')).not.toBeNull();

  await alertMenuButton.click();
  await expect
    .element(page.getByRole("button", { name: "GPT-5.4: usage limits unavailable" }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "dev-box: status unavailable" }))
    .toBeVisible();
});

it.each(["blur", "Enter"] as const)(
  "preserves a concurrent title update when an untouched rename ends with %s",
  async (finish) => {
    setupServer();
    persisted.title = "New thread";
    await using screen = await render(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for New thread" }).dblClick();
    const input = screen.getByRole("textbox", { name: "Thread title" });
    await expect.element(input).toHaveValue("New thread");

    persisted.title = "Fix login redirect";
    await screen.rerender(header(persisted.title));
    if (finish === "Enter") await userEvent.keyboard("{Enter}");
    else await screen.getByText("Outside rename").click();

    await expect.element(input).not.toBeInTheDocument();
    expect(persisted.title).toBe("Fix login redirect");

    await screen.rerender(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for Fix login redirect" }).dblClick();
    await screen.getByRole("textbox", { name: "Thread title" }).fill("My edited title");
    persisted.title = "Another concurrent title";
    await screen.rerender(header(persisted.title));
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("textbox", { name: "Thread title" }))
      .not.toBeInTheDocument();
    expect(persisted.title).toBe("My edited title");
  },
);

it("opens the thread menu on a desktop title click without waiting", async () => {
  setupServer();
  openMenu.mockClear();
  using _bridge = stubGlobal("desktopBridge", {});
  await using screen = await render(header("New thread"));
  await screen.getByRole("button", { name: "Thread actions for New thread" }).click();
  expect(openMenu).toHaveBeenCalledOnce();
});

it("keeps the Escape that cancels a rename from also reaching window shortcuts", async () => {
  setupServer();
  persisted.title = "New thread";
  await using screen = await render(header(persisted.title));
  await screen.getByRole("button", { name: "Thread actions for New thread" }).dblClick();
  const input = screen.getByRole("textbox", { name: "Thread title" });
  await input.fill("Unsaved title");

  // The thread find bar closes from a window keydown listener that skips handled events.
  const windowEscapes: boolean[] = [];
  const recordEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") windowEscapes.push(event.defaultPrevented);
  };
  window.addEventListener("keydown", recordEscape);
  using _listener = {
    [Symbol.dispose]: () => window.removeEventListener("keydown", recordEscape),
  };
  await userEvent.keyboard("{Escape}");

  await expect.element(input).not.toBeInTheDocument();
  expect(persisted.title).toBe("New thread");
  expect(windowEscapes).toEqual([true]);
});
