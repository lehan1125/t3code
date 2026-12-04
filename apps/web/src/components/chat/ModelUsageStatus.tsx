import { PROVIDER_DISPLAY_NAMES, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ModelUsageStatusBody } from "./ModelUsageStatusBody";
import { contextUsedPercent, resolveModelQuotas } from "./ModelUsageStatus.logic";
import type { ThreadDetailsUsageInput } from "./ThreadDetailsUsage";
import { limitTone } from "./ThreadDetailsUsage.logic";

export function ModelUsageStatus(
  props: ThreadDetailsUsageInput & { readonly environmentId: EnvironmentId },
) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { windows, instanceLimits } = resolveModelQuotas(props, now);
  const provider = props.providers.find((entry) => entry.instanceId === props.providerInstanceId);
  const providerName =
    provider?.displayName ??
    (provider && (PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver));
  const percentLeft = windows.length > 0 ? Math.min(...windows.map(({ left }) => left)) : null;
  const percentUsed = contextUsedPercent(props.contextWindow);
  const percent = percentLeft ?? percentUsed;
  const tone =
    percentLeft !== null
      ? limitTone(percentLeft)
      : percentUsed === null
        ? null
        : limitTone(100 - percentUsed);
  const value =
    percentLeft !== null
      ? gt("{left}% left", { left: percentLeft })
      : percentUsed !== null
        ? gt("{used}% used", { used: percentUsed })
        : null;
  const label =
    percentLeft !== null
      ? gt("Model usage: {left}% left", { left: percentLeft })
      : percentUsed !== null
        ? gt("Model usage: context {used}% used", { used: percentUsed })
        : gt("Model usage");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="ghost-muted" size="compact" />}
        aria-label={label}
        title={label}
      >
        <span
          className={cn(
            "inline-flex items-center gap-1.5 tabular-nums",
            tone === "error" && "text-error-foreground",
            tone === "warning" && "text-warning-foreground",
          )}
        >
          <GaugeIcon aria-hidden />
          {value !== null && (
            <>
              <span className="@max-sm:hidden">{value}</span>
              <span className="@sm:hidden">{percent}%</span>
            </>
          )}
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" aria-label={gt("Model usage")}>
        {open && (
          <ModelUsageStatusBody
            environmentId={props.environmentId}
            provider={provider}
            providerName={providerName}
            model={props.model}
            context={props.contextWindow}
            quota={{ windows, instanceLimits, now }}
          />
        )}
      </PopoverPopup>
    </Popover>
  );
}
