import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  type UsageLimitSourceSnapshot,
  UsageLimitSourceId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  contextRemainingPercent,
  type ModelQuotaWindow,
  resolveModelQuotas,
  selectHeaderQuotaWindows,
} from "./ModelUsageStatus.logic";

const NOW = Date.parse("2026-10-30T12:00:00.000Z");
const CHECKED_AT = "2026-10-30T11:59:00.000Z";
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");
const CLAUDE_INSTANCE = ProviderInstanceId.make("claudeAgent");

function quotaWindow(
  key: string,
  kind: ServerProviderUsageWindow["kind"],
  left: number,
): ModelQuotaWindow {
  return {
    key,
    kind,
    label: key,
    left,
    resetAt: Number.NaN,
    timeLeft: null,
    pace: null,
    checkedAt: CHECKED_AT,
  };
}

function makeProvider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: CLAUDE_INSTANCE,
    driver: CLAUDE_DRIVER,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: CHECKED_AT,
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

function makeContext(overrides: Partial<ContextWindowSnapshot> = {}): ContextWindowSnapshot {
  return {
    usedTokens: 42_000,
    maxTokens: 200_000,
    usedPercentage: 21,
    remainingPercentage: 79,
    remainingTokens: 158_000,
    updatedAt: CHECKED_AT,
    autoCompactThreshold: null,
    compactsAutomatically: null,
    ...overrides,
  };
}

describe("resolveModelQuotas", () => {
  it("preserves window kind across instance, http quota, and pool paths", () => {
    const provider = makeProvider({
      usageLimits: {
        checkedAt: CHECKED_AT,
        windows: [
          { id: "five_hour", kind: "session", label: "Session", usedPercent: 42 },
          { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 74 },
        ],
      },
    });
    const httpSource: UsageLimitSourceSnapshot = {
      id: UsageLimitSourceId.make("http-quota"),
      kind: "http",
      label: "Quota API",
      checkedAt: CHECKED_AT,
      accounts: [],
      quotaAccounts: [
        {
          id: "acct-1",
          label: "Team",
          providerInstanceId: CLAUDE_INSTANCE,
          windows: [{ id: "m1", kind: "monthly", label: "Monthly", usedPercent: 30 }],
        },
      ],
    };

    const instanceResult = resolveModelQuotas(
      {
        providerInstanceId: CLAUDE_INSTANCE,
        model: "claude-sonnet-4-5",
        providers: [provider],
        sources: [httpSource],
      },
      NOW,
    );
    expect(instanceResult.windows.map(({ key, kind, left }) => ({ key, kind, left }))).toEqual([
      { key: "five_hour", kind: "session", left: 58 },
      { key: "seven_day", kind: "weekly", left: 26 },
      { key: JSON.stringify(["http-quota", "acct-1", "m1"]), kind: "monthly", left: 70 },
    ]);

    const hubProvider = makeProvider({
      auth: {
        status: "authenticated",
        type: "customEndpoint",
        endpoint: "http://127.0.0.1:8317",
      },
      usageLimits: {
        checkedAt: CHECKED_AT,
        windows: [],
        unavailable: { reason: "unsupported" },
      },
    });
    const hubSource: UsageLimitSourceSnapshot = {
      id: UsageLimitSourceId.make("hub"),
      kind: "cliproxy",
      label: "Hub",
      origin: "http://127.0.0.1:8317",
      checkedAt: CHECKED_AT,
      accounts: [
        {
          id: "acct-a",
          driver: CLAUDE_DRIVER,
          usageLimits: {
            checkedAt: CHECKED_AT,
            windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: 25 }],
          },
        },
      ],
    };
    const poolResult = resolveModelQuotas(
      {
        providerInstanceId: CLAUDE_INSTANCE,
        model: "claude-sonnet-4-5",
        providers: [hubProvider],
        sources: [hubSource],
      },
      NOW,
    );
    expect(poolResult.windows.map(({ kind, left }) => ({ kind, left }))).toEqual([
      { kind: "session", left: 75 },
    ]);
  });
});

describe("selectHeaderQuotaWindows", () => {
  it("picks the tightest session and weekly windows and selects the tighter one for compact", () => {
    const sessionLoose = quotaWindow("s-loose", "session", 70);
    const sessionTight = quotaWindow("s-tight", "session", 58);
    const weeklyGeneral = quotaWindow("w-general", "weekly", 45);
    const weeklyModel = quotaWindow("w-model", "weekly", 26);

    const display = selectHeaderQuotaWindows([
      sessionLoose,
      sessionTight,
      weeklyGeneral,
      weeklyModel,
    ]);
    expect(display).toEqual({
      session: sessionTight,
      weekly: weeklyModel,
      alertOther: null,
      fallback: null,
      compact: weeklyModel,
      tightest: weeklyModel,
    });
  });

  it("picks session on a tie and handles single session or weekly windows", () => {
    const session = quotaWindow("s", "session", 40);
    const weekly = quotaWindow("w", "weekly", 40);
    expect(selectHeaderQuotaWindows([session, weekly]).compact).toBe(session);
    expect(selectHeaderQuotaWindows([session])).toEqual({
      session,
      weekly: null,
      alertOther: null,
      fallback: null,
      compact: session,
      tightest: session,
    });
    expect(selectHeaderQuotaWindows([weekly])).toEqual({
      session: null,
      weekly,
      alertOther: null,
      fallback: null,
      compact: weekly,
      tightest: weekly,
    });
  });

  it("falls back to monthly or other windows when needed and surfaces alerting/exhausted other windows", () => {
    const monthly = quotaWindow("m", "monthly", 35);
    const other = quotaWindow("o", "other", 15);
    expect(selectHeaderQuotaWindows([monthly, other])).toEqual({
      session: null,
      weekly: null,
      alertOther: null,
      fallback: other,
      compact: other,
      tightest: other,
    });

    const session = quotaWindow("s", "session", 60);
    const weekly = quotaWindow("w", "weekly", 50);
    expect(selectHeaderQuotaWindows([session, weekly, monthly])).toEqual({
      session,
      weekly,
      alertOther: null,
      fallback: null,
      compact: weekly,
      tightest: monthly,
    });

    const exhaustedMonthly = quotaWindow("m-empty", "monthly", 0);
    expect(selectHeaderQuotaWindows([session, weekly, exhaustedMonthly])).toEqual({
      session,
      weekly,
      alertOther: exhaustedMonthly,
      fallback: null,
      compact: exhaustedMonthly,
      tightest: exhaustedMonthly,
    });

    const exhaustedWeekly = quotaWindow("w-empty", "weekly", 0);
    expect(selectHeaderQuotaWindows([session, exhaustedWeekly, exhaustedMonthly])).toEqual({
      session,
      weekly: exhaustedWeekly,
      alertOther: exhaustedMonthly,
      fallback: null,
      compact: exhaustedWeekly,
      tightest: exhaustedWeekly,
    });
  });

  it("returns nulls when there are no windows", () => {
    expect(selectHeaderQuotaWindows([])).toEqual({
      session: null,
      weekly: null,
      alertOther: null,
      fallback: null,
      compact: null,
      tightest: null,
    });
  });
});

describe("contextRemainingPercent", () => {
  it("uses clamped and rounded remainingPercentage when available", () => {
    expect(contextRemainingPercent(makeContext({ remainingPercentage: 78.6 }))).toBe(79);
    expect(contextRemainingPercent(makeContext({ remainingPercentage: -5 }))).toBe(0);
    expect(contextRemainingPercent(makeContext({ remainingPercentage: 112 }))).toBe(100);
  });

  it("falls back to 100 - usedPercentage when remainingPercentage is null", () => {
    expect(
      contextRemainingPercent(makeContext({ remainingPercentage: null, usedPercentage: 42.4 })),
    ).toBe(58);
    expect(
      contextRemainingPercent(makeContext({ remainingPercentage: null, usedPercentage: 120 })),
    ).toBe(0);
    expect(
      contextRemainingPercent(makeContext({ remainingPercentage: null, usedPercentage: -10 })),
    ).toBe(100);
  });

  it("returns null when context, maxTokens, or both percentages are unavailable", () => {
    expect(contextRemainingPercent(null)).toBeNull();
    expect(contextRemainingPercent(makeContext({ maxTokens: null }))).toBeNull();
    expect(contextRemainingPercent(makeContext({ maxTokens: 0 }))).toBeNull();
    expect(
      contextRemainingPercent(makeContext({ remainingPercentage: null, usedPercentage: null })),
    ).toBeNull();
  });
});
