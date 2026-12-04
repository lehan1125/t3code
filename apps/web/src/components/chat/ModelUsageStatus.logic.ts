import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  type LimitPace,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

import {
  nextPoolReset,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
} from "./ThreadDetailsUsage.logic";
import type { ThreadDetailsUsageInput } from "./ThreadDetailsUsage";

export interface ModelQuotaWindow {
  readonly key: string;
  readonly label: string;
  readonly accountLabel?: string;
  readonly left: number;
  readonly resetAt: number;
  readonly timeLeft: number | null;
  readonly pace: LimitPace | null;
  readonly checkedAt: string | undefined;
}

function instanceWindow(window: ServerProviderUsageWindow, now: number) {
  return {
    label: window.label,
    left: remainingPercent(window),
    resetAt: Date.parse(window.resetsAt ?? ""),
    timeLeft: paceRemainingPercent(window, now),
    pace: paceOf(window, now),
  };
}

export function resolveModelQuotas(
  { providerInstanceId, model, providers, sources }: ThreadDetailsUsageInput,
  now: number,
) {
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

export function contextUsedPercent(context: ContextWindowSnapshot | null) {
  if (!context?.maxTokens || context.usedPercentage == null) return null;
  return Math.round(Math.max(0, Math.min(100, context.usedPercentage)));
}
