import {
  AuthDiagnosticsReadScope,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { useState } from "react";

import { usePrimarySettings } from "~/hooks/useSettings";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatFullTimestamp } from "~/timestampFormat";
import { Button } from "../ui/button";
import { PopoverTitle } from "../ui/popover";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "../usage/usageProviders";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import {
  contextUsedPercent,
  newestCheck,
  type ModelQuotaWindow,
  type resolveModelQuotas,
} from "./ModelUsageStatus.logic";
import { RecentModelUsage } from "./RecentModelUsage";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { PACE_LABEL } from "./ThreadDetailsUsage";
import { limitTone } from "./ThreadDetailsUsage.logic";

const RECENT_USAGE_DAYS = 7;

function UsageBar({
  percent,
  tick,
  tone,
}: {
  readonly percent: number;
  readonly tick: number | null;
  readonly tone: ReturnType<typeof limitTone>;
}) {
  return (
    <div aria-hidden className="relative h-1 rounded-full bg-muted-foreground/25">
      <div
        className={cn(
          "h-full rounded-full",
          tone === "error" ? "bg-error" : tone === "warning" ? "bg-warning" : "bg-foreground/70",
        )}
        style={{ width: `${percent}%` }}
      />
      {tick !== null && (
        <span
          className="absolute -top-0.5 h-2 w-px bg-foreground/75"
          style={{ left: `clamp(0px, ${tick}%, calc(100% - 1px))` }}
        />
      )}
    </div>
  );
}

function QuotaWindow({ window, now }: { readonly window: ModelQuotaWindow; readonly now: number }) {
  const gt = useGT();
  const m = useMessages();
  const tone = limitTone(window.left);
  return (
    <li className="grid gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 wrap-break-word">
          {window.label}
          {window.accountLabel && (
            <span className="text-muted-foreground"> · {window.accountLabel}</span>
          )}
        </span>
        <span
          className={cn(
            "shrink-0 tabular-nums",
            tone === "error" && "text-error-foreground",
            tone === "warning" && "text-warning-foreground",
          )}
        >
          {gt("{left}% left", { left: window.left })}
        </span>
      </div>
      <UsageBar percent={window.left} tick={window.timeLeft} tone={tone} />
      {window.resetAt > now || window.pace ? (
        <div className="flex flex-wrap justify-between gap-x-2 text-muted-foreground">
          {window.resetAt > now && (
            <span>
              {gt("Resets in {duration}", { duration: formatDuration(window.resetAt - now, m) })}
            </span>
          )}
          {window.pace && <span>{m(PACE_LABEL[window.pace])}</span>}
        </div>
      ) : null}
    </li>
  );
}

function CurrentContext({ context }: { readonly context: ContextWindowSnapshot }) {
  const gt = useGT();
  const m = useMessages();
  const percent = contextUsedPercent(context);
  const { maxTokens, usedTokens, autoCompactThreshold } = context;
  const tokens = formatContextWindowTokens(usedTokens);
  const threshold = autoCompactThreshold && autoCompactThreshold > 0 ? autoCompactThreshold : null;
  const tick =
    threshold && maxTokens && threshold < maxTokens ? (threshold / maxTokens) * 100 : null;
  return (
    <section className="grid gap-1.5 border-t pt-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-medium">{gt("Context window")}</h3>
        {percent !== null && (
          <span className="tabular-nums">{gt("{used}% used", { used: percent })}</span>
        )}
      </div>
      {percent !== null && (
        <UsageBar percent={percent} tick={tick} tone={limitTone(100 - percent)} />
      )}
      <p className="text-muted-foreground">
        {maxTokens && maxTokens > 0
          ? gt("{used} of {max} tokens", {
              used: tokens,
              max: formatContextWindowTokens(maxTokens),
            })
          : gt("{usedTokens} tokens used", { usedTokens: tokens })}
      </p>
      {(threshold !== null || context.compactsAutomatically) && (
        <p className="text-muted-foreground">
          {formatContextWindowCompactionMessage(threshold, m)}
        </p>
      )}
    </section>
  );
}

type ModelUsageStatusBodyProps = {
  readonly environmentId: EnvironmentId;
  readonly provider: ServerProvider | undefined;
  readonly providerName: string | undefined;
  readonly model: string | null;
  readonly context: ContextWindowSnapshot | null;
  readonly quota: ReturnType<typeof resolveModelQuotas> & { readonly now: number };
};

export function ModelUsageStatusBody({
  environmentId,
  provider,
  providerName,
  model,
  context,
  quota,
}: ModelUsageStatusBodyProps) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const canReadDiagnostics = useEnvironmentScope(environmentId, AuthDiagnosticsReadScope);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const usageProvider = PROVIDER_ORDER.find(
    (kind) => PROVIDER_PRESENTATION[kind].driverKind === provider?.driver,
  );
  const selector = usageProvider && model ? { provider: usageProvider, model } : null;
  const summaryQuery = useEnvironmentQuery(
    canReadDiagnostics && selector
      ? serverEnvironment.usageSummary({
          environmentId,
          input: {
            ...makeWindow(RECENT_USAGE_DAYS, new Date(quota.now)),
            modelFilter: { include: [selector] },
          },
        })
      : null,
    m,
  );
  const summary = summaryQuery.data?.modelFilter?.include?.some(
    (applied) => applied.provider === selector?.provider && applied.model === selector?.model,
  )
    ? summaryQuery.data
    : null;
  const checkedAt =
    newestCheck([
      summary?.readAt,
      quota.instanceLimits?.checkedAt,
      ...quota.windows.map((window) => window.checkedAt),
    ]) ??
    provider?.checkedAt ??
    context?.updatedAt;
  const modelName =
    provider?.models.find(
      (entry) => entry.slug === model || (model && entry.aliases?.includes(model)),
    )?.name ?? model;
  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    if (
      selector &&
      !summaryQuery.isPending &&
      readEnvironmentScope(environmentId, AuthDiagnosticsReadScope)
    )
      summaryQuery.refresh();
    void settlePromise(() =>
      refreshUsageLimits(environmentId, async () => {
        const result = await refreshProviders({ environmentId, input: {} });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      }),
    ).then((result) => {
      if (result._tag === "Failure") setRefreshError(formatEnvironmentQueryError(result.cause, m));
      setRefreshing(false);
    });
  };

  return (
    <div className="grid gap-3 text-xs">
      <header className="flex items-center gap-2">
        {provider && providerName ? (
          <ProviderInstanceIcon
            driverKind={provider.driver}
            displayName={providerName}
            accentColor={provider.accentColor}
          />
        ) : (
          <GaugeIcon aria-hidden className="size-5 shrink-0" />
        )}
        <div className="grid min-w-0 gap-1">
          <PopoverTitle className="wrap-break-word">{modelName ?? gt("Model usage")}</PopoverTitle>
          {providerName && (
            <p className="wrap-break-word text-muted-foreground">
              {providerName}
              {provider?.auth.label ? ` · ${provider.auth.label}` : null}
            </p>
          )}
        </div>
      </header>
      {summary && <RecentModelUsage summary={summary} environmentId={environmentId} />}
      <section className="grid gap-1.5 border-t pt-3">
        <h3 className="font-medium">{gt("Usage limits")}</h3>
        {quota.windows.length > 0 ? (
          <ul className="grid gap-2.5">
            {quota.windows.map((window) => (
              <QuotaWindow key={window.key} window={window} now={quota.now} />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            {quota.instanceLimits?.unavailable
              ? limitsNotice(quota.instanceLimits, m)
              : gt("No quota windows are reported for this model.")}
          </p>
        )}
      </section>
      {context && <CurrentContext context={context} />}
      {refreshError && (
        <p role="alert" className="text-error-foreground">
          {refreshError}
        </p>
      )}
      <footer className="flex flex-wrap items-center gap-2 border-t pt-3">
        {checkedAt && (
          <p className="w-full text-muted-foreground">
            {gt("Last checked {time}", { time: formatFullTimestamp(checkedAt, timestampFormat) })}
          </p>
        )}
        <Button size="xs" variant="outline" onClick={refresh} disabled={refreshing}>
          {gt("Refresh", { $context: "verb, reload data" })}
        </Button>
        <Button size="xs" variant="ghost-muted" render={<Link to="/usage" />}>
          {gt("All usage")}
        </Button>
      </footer>
    </div>
  );
}
