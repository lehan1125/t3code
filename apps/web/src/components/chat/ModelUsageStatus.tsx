import {
  PROVIDER_DISPLAY_NAMES,
  type EnvironmentId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { Fragment, useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ModelUsageStatusBody } from "./ModelUsageStatusBody";
import {
  type HeaderQuotaDisplay,
  type ModelQuotaWindow,
  resolveModelQuotas,
  selectHeaderQuotaWindows,
} from "./ModelUsageStatus.logic";
import type { ThreadDetailsUsageInput } from "./ThreadDetailsUsage";
import { limitTone } from "./ThreadDetailsUsage.logic";

export interface ResolvedModelUsageData {
  readonly windows: readonly ModelQuotaWindow[];
  readonly instanceLimits: ServerProviderUsageLimits | null;
  readonly now: number;
  readonly display: HeaderQuotaDisplay;
  readonly provider: ServerProvider | undefined;
  readonly providerName: string | undefined;
  readonly modelName: string | null;
  readonly tone: ReturnType<typeof limitTone>;
}

function quotaPercentClassName(left: number): string {
  const tone = limitTone(left);
  if (tone === "error") return "text-error-foreground";
  if (tone === "warning") return "text-warning-foreground";
  return "text-foreground";
}

function QuotaSlot({
  shortLabel,
  window,
  hideSlotInCompact,
  hideLabelInCompact,
}: {
  readonly shortLabel: string;
  readonly window: ModelQuotaWindow;
  readonly hideSlotInCompact: boolean;
  readonly hideLabelInCompact: boolean;
}) {
  return (
    <span
      className={cn("inline-flex items-baseline gap-1", hideSlotInCompact && "@max-[520px]:hidden")}
    >
      <span className={cn("text-muted-foreground", hideLabelInCompact && "@max-[520px]:hidden")}>
        {shortLabel}
      </span>
      <span className={quotaPercentClassName(window.left)}>{window.left}%</span>
    </span>
  );
}

export function ModelUsageQuotaNumbers({
  display,
  compactResponsive = true,
}: {
  readonly display: HeaderQuotaDisplay;
  readonly compactResponsive?: boolean;
}) {
  const gt = useGT();
  const sessionTag = gt("5h", { $context: "short label for 5-hour session quota window" });
  const weeklyTag = gt("wk", { $context: "short label for weekly quota window" });
  const monthlyTag = gt("mo", { $context: "short label for monthly quota window" });
  if (display.session !== null || display.weekly !== null) {
    const alertOtherTag = display.alertOther?.kind === "monthly" ? monthlyTag : null;
    const slots = [
      display.session !== null
        ? { key: "session", shortLabel: sessionTag, window: display.session }
        : null,
      display.weekly !== null
        ? { key: "weekly", shortLabel: weeklyTag, window: display.weekly }
        : null,
      display.alertOther !== null
        ? { key: "other", shortLabel: alertOtherTag, window: display.alertOther }
        : null,
    ].filter((slot) => slot !== null);
    return (
      <>
        {slots.map((slot, index) => (
          <Fragment key={slot.key}>
            {index > 0 && (
              <span
                aria-hidden
                className={cn("text-muted-foreground", compactResponsive && "@max-[520px]:hidden")}
              >
                ·
              </span>
            )}
            {slot.shortLabel !== null ? (
              <QuotaSlot
                shortLabel={slot.shortLabel}
                window={slot.window}
                hideSlotInCompact={compactResponsive && display.compact !== slot.window}
                hideLabelInCompact={compactResponsive}
              />
            ) : (
              <span
                className={cn(
                  quotaPercentClassName(slot.window.left),
                  compactResponsive && display.compact !== slot.window && "@max-[520px]:hidden",
                )}
              >
                {slot.window.left}%
              </span>
            )}
          </Fragment>
        ))}
      </>
    );
  }
  if (display.fallback !== null) {
    return (
      <span className={quotaPercentClassName(display.fallback.left)}>{display.fallback.left}%</span>
    );
  }
  return null;
}

export function useModelUsageData(
  input: Omit<ThreadDetailsUsageInput, "contextWindow">,
): ResolvedModelUsageData {
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { windows, instanceLimits } = resolveModelQuotas(input, now);
  const display = selectHeaderQuotaWindows(windows);
  const provider = input.providers.find((entry) => entry.instanceId === input.providerInstanceId);
  const providerName =
    provider?.displayName ??
    (provider && (PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver));
  const modelName =
    provider?.models.find(
      (entry) =>
        entry.slug === input.model || (input.model && entry.aliases?.includes(input.model)),
    )?.name ?? input.model;
  const tone = display.tightest !== null ? limitTone(display.tightest.left) : null;
  return {
    windows,
    instanceLimits,
    now,
    display,
    provider,
    providerName,
    modelName,
    tone,
  };
}

export function useModelUsageAriaLabel(windows: readonly ModelQuotaWindow[]): string {
  const gt = useGT();
  if (windows.length === 0) return gt("Model usage");
  const summary = windows
    .map((window) => gt("{label} {left}% left", { label: window.label, left: window.left }))
    .join(" · ");
  return gt("Model usage: {summary}", { summary });
}

export function ModelUsageStatusControl({
  environmentId,
  model,
  data,
}: {
  readonly environmentId: EnvironmentId;
  readonly model: string | null;
  readonly data: ResolvedModelUsageData;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const label = useModelUsageAriaLabel(data.windows);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="ghost-muted" size="compact" />}
        aria-label={label}
        title={label}
      >
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <GaugeIcon aria-hidden />
          <ModelUsageQuotaNumbers display={data.display} />
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" aria-label={gt("Model usage")}>
        {open && (
          <ModelUsageStatusBody
            environmentId={environmentId}
            provider={data.provider}
            providerName={data.providerName}
            model={model}
            quota={{
              windows: data.windows,
              instanceLimits: data.instanceLimits,
              now: data.now,
            }}
          />
        )}
      </PopoverPopup>
    </Popover>
  );
}

export function ModelUsageStatus(
  props: ThreadDetailsUsageInput & { readonly environmentId: EnvironmentId },
) {
  const data = useModelUsageData(props);
  return (
    <ModelUsageStatusControl environmentId={props.environmentId} model={props.model} data={data} />
  );
}
