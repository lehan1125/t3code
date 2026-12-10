import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  type LimitPace,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

import {
  limitTone,
  nextPoolReset,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
} from "./ThreadDetailsUsage.logic";
import type { ThreadDetailsUsageInput } from "./ThreadDetailsUsage";

const MIN_PERCENT = 0;
const MAX_PERCENT = 100;

export interface ModelQuotaWindow {
  readonly key: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly accountLabel?: string;
  readonly left: number;
  readonly resetAt: number;
  readonly timeLeft: number | null;
  readonly pace: LimitPace | null;
  readonly checkedAt: string | undefined;
}

export interface HeaderQuotaDisplay {
  readonly session: ModelQuotaWindow | null;
  readonly weekly: ModelQuotaWindow | null;
  readonly alertOther: ModelQuotaWindow | null;
  readonly fallback: ModelQuotaWindow | null;
  readonly compact: ModelQuotaWindow | null;
  readonly tightest: ModelQuotaWindow | null;
}

function instanceWindow(window: ServerProviderUsageWindow, now: number) {
  return {
    kind: window.kind,
    label: window.label,
    left: remainingPercent(window),
    resetAt: Date.parse(window.resetsAt ?? ""),
    timeLeft: paceRemainingPercent(window, now),
    pace: paceOf(window, now),
  };
}

export function resolveModelQuotas(
  { providerInstanceId, model, providers, sources }: Omit<ThreadDetailsUsageInput, "contextWindow">,
  now: number,
): {
  readonly windows: readonly ModelQuotaWindow[];
  readonly instanceLimits: ServerProviderUsageLimits | null;
} {
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources);
  const windows: ModelQuotaWindow[] = quotas.map(({ key, accountLabel, checkedAt, window }) => ({
    key,
    accountLabel,
    checkedAt,
    ...instanceWindow(window, now),
  }));
  const instanceLimits = resolved?.kind === "instance" ? resolved.limits : null;
  if (instanceLimits && limitsNotice(instanceLimits) === null) {
    windows.unshift(
      ...instanceLimits.windows.map((window) => ({
        key: window.id,
        checkedAt: instanceLimits.checkedAt,
        ...instanceWindow(window, now),
      })),
    );
  }
  if (resolved?.kind === "pool") {
    windows.unshift(
      ...resolved.windows.map((window) => ({
        key: window.id,
        kind: window.kind,
        label: window.label,
        left: window.remainingPercent,
        resetAt: nextPoolReset(window, now)?.at ?? Number.NaN,
        timeLeft: null,
        pace: window.pace,
        checkedAt: newestCheck(window.members.map(({ account }) => account.limits.checkedAt)),
      })),
    );
  }
  return { windows, instanceLimits };
}

function tightestWindow(windows: readonly ModelQuotaWindow[]): ModelQuotaWindow | null {
  let tightest: ModelQuotaWindow | null = null;
  for (const window of windows) {
    if (tightest === null || window.left < tightest.left) {
      tightest = window;
    }
  }
  return tightest;
}

export function selectHeaderQuotaWindows(windows: readonly ModelQuotaWindow[]): HeaderQuotaDisplay {
  const session = tightestWindow(windows.filter((window) => window.kind === "session"));
  const weekly = tightestWindow(windows.filter((window) => window.kind === "weekly"));
  const other = tightestWindow(
    windows.filter((window) => window.kind !== "session" && window.kind !== "weekly"),
  );
  const tightest = tightestWindow(windows);
  if (session !== null || weekly !== null) {
    const primaryTightest =
      session !== null && weekly !== null
        ? session.left <= weekly.left
          ? session
          : weekly
        : (session ?? weekly);
    const alertOther = other !== null && limitTone(other.left) !== null ? other : null;
    const compact =
      alertOther !== null && (primaryTightest === null || alertOther.left < primaryTightest.left)
        ? alertOther
        : primaryTightest;
    return { session, weekly, alertOther, fallback: null, compact, tightest };
  }
  return {
    session: null,
    weekly: null,
    alertOther: null,
    fallback: tightest,
    compact: tightest,
    tightest,
  };
}

export function newestCheck(timestamps: readonly (string | undefined)[]) {
  return timestamps.reduce<string | undefined>(
    (latest, timestamp) =>
      timestamp !== undefined &&
      (latest === undefined || Date.parse(timestamp) > Date.parse(latest))
        ? timestamp
        : latest,
    undefined,
  );
}

export function contextRemainingPercent(context: ContextWindowSnapshot | null): number | null {
  if (!context?.maxTokens || context.maxTokens <= 0) return null;
  if (context.remainingPercentage != null && Number.isFinite(context.remainingPercentage)) {
    return Math.round(Math.max(MIN_PERCENT, Math.min(MAX_PERCENT, context.remainingPercentage)));
  }
  if (context.usedPercentage != null && Number.isFinite(context.usedPercentage)) {
    return Math.round(
      Math.max(MIN_PERCENT, Math.min(MAX_PERCENT, MAX_PERCENT - context.usedPercentage)),
    );
  }
  return null;
}
