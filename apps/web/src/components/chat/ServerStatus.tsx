import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { AlertCircleIcon, CpuIcon, MemoryStickIcon } from "lucide-react";
import { useState } from "react";

import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { cn } from "~/lib/utils";
import { useEnvironmentQuery, useEnvironmentQueryRefresh } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { resolveServerLoadSummary, type ServerLoadSummary } from "./ServerStatus.logic";
import { ServerStatusPopupBody, type ServerStatusData } from "./ServerStatusBody";

const CLOSED_INTERVAL_MS = 10_000;
const OPEN_INTERVAL_MS = 5_000;

export { ServerStatusPopupBody, type ServerStatusData };

function formatPercent(percent: number | null): string {
  return percent === null ? "–" : `${percent}%`;
}

export function useServerStatusData(
  environmentId: EnvironmentId,
  fastRefresh: boolean,
): ServerStatusData {
  const messages = useMessages();
  const atom = serverEnvironment.hostResources({ environmentId, input: {} });
  const query = useEnvironmentQuery(atom, messages);
  const control = useEnvironmentQueryRefresh(atom);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const refresh = () => {
    if (!control.isPending()) control.refresh();
  };
  useLiveRefresh(refresh, {
    key: `server-status:${environmentId}`,
    intervalMs: fastRefresh ? OPEN_INTERVAL_MS : CLOSED_INTERVAL_MS,
    minIntervalMs: fastRefresh ? OPEN_INTERVAL_MS : CLOSED_INTERVAL_MS,
  });
  const snapshot = query.data ?? null;
  return {
    snapshot,
    error: query.error,
    config,
    summary: resolveServerLoadSummary(snapshot),
    hasErrorWithoutData: Boolean(query.error && !snapshot),
    refresh,
  };
}

export function ServerLoadInline({ summary }: { readonly summary: ServerLoadSummary }) {
  const gt = useGT();
  const cpuText = formatPercent(summary.cpu);
  const memoryText = formatPercent(summary.memory);
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums">
      {summary.cpuHot && (
        <>
          <span className="inline-flex items-center gap-1 text-error-foreground">
            <CpuIcon aria-hidden className="size-3.5 text-error-foreground" />
            <span className="sr-only">{gt("CPU")} </span>
            {cpuText}
          </span>
          <span aria-hidden className="text-muted-foreground">
            ·
          </span>
        </>
      )}
      <span
        className={cn(
          "inline-flex items-center gap-1",
          summary.memoryHot
            ? "text-error-foreground"
            : summary.memory === null
              ? "text-muted-foreground"
              : "text-foreground",
        )}
      >
        <MemoryStickIcon
          aria-hidden
          className={cn(
            "size-3.5",
            summary.memoryHot ? "text-error-foreground" : "text-muted-foreground",
          )}
        />
        <span className="sr-only">{gt("Memory")} </span>
        {memoryText}
      </span>
    </span>
  );
}

export function ServerStatusControl({
  data,
  onOpenChange,
}: {
  readonly data: ServerStatusData;
  readonly onOpenChange?: (open: boolean) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const label = data.hasErrorWithoutData
    ? gt("Server status unavailable")
    : gt("Server status: CPU {cpu}, memory {memory}", {
        cpu: formatPercent(data.summary.cpu),
        memory: formatPercent(data.summary.memory),
      });
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
    if (next) data.refresh();
  };
  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant={data.summary.isHot ? "destructive-outline" : "ghost-muted"}
            size="compact"
          />
        }
        aria-label={label}
        title={label}
      >
        {data.hasErrorWithoutData ? (
          <span className="inline-flex items-center gap-1 text-error-foreground">
            <AlertCircleIcon aria-hidden className="size-3.5 text-error-foreground" />
            <span className="@max-[520px]:hidden">
              <T>Status unavailable</T>
            </span>
          </span>
        ) : (
          <ServerLoadInline summary={data.summary} />
        )}
      </PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <ServerStatusPopupBody data={data} />
      </PopoverPopup>
    </Popover>
  );
}

function ActiveServerStatus({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const [open, setOpen] = useState(false);
  const data = useServerStatusData(environmentId, open);
  return <ServerStatusControl data={data} onOpenChange={setOpen} />;
}

export function ServerStatus({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  return canRead ? <ActiveServerStatus key={environmentId} environmentId={environmentId} /> : null;
}
