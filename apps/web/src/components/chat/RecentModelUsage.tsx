import { USAGE_CONTRACT_VERSION, type EnvironmentId, type UsageSummary } from "@t3tools/contracts";
import { formatCount, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { isModelCostUnknown, mergeUsage } from "@t3tools/shared/usageMerge";
import { useGT, useLocale } from "gt-react";

export function RecentModelUsage({
  summary,
  environmentId,
}: {
  readonly summary: UsageSummary;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const locale = useLocale();
  const totals = mergeUsage([{ environmentId, label: "", summary }], USAGE_CONTRACT_VERSION);
  if (totals.models.length === 0) return null;
  return (
    <section aria-label={gt("Recent model usage")} className="grid gap-1.5 border-t pt-3">
      <h3 className="font-medium">{gt("Last 7 days")}</h3>
      <dl className="grid grid-cols-3 gap-2 tabular-nums">
        <div>
          <dt className="text-muted-foreground">{gt("Tokens")}</dt>
          <dd>{formatTokens(totals.totalTokens)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{gt("Estimated cost")}</dt>
          <dd>
            {totals.models.every(isModelCostUnknown)
              ? gt("Unpriced")
              : formatUsd(totals.costUsd, locale)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{gt("Sessions")}</dt>
          <dd>{formatCount(totals.sessions, locale)}</dd>
        </div>
      </dl>
    </section>
  );
}
