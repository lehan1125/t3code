import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ChevronRightIcon,
  EllipsisIcon,
  GaugeIcon,
  ServerIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  ModelUsageQuotaNumbers,
  type ResolvedModelUsageData,
  useModelUsageAriaLabel,
} from "./ModelUsageStatus";
import { ModelUsageStatusBody } from "./ModelUsageStatusBody";
import { ServerLoadInline, type ServerStatusData, ServerStatusPopupBody } from "./ServerStatus";

type CollapsedMenuView = "summary" | "usage" | "server";

export interface CollapsedStatusMenuProps {
  readonly environmentId: EnvironmentId;
  readonly model: string | null;
  readonly usageData: ResolvedModelUsageData;
  readonly serverData: ServerStatusData | null;
  readonly onServerDetailOpenChange: (open: boolean) => void;
}

function SummaryRow({
  icon,
  label,
  value,
  ariaLabel,
  onClick,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly value: ReactNode;
  readonly ariaLabel: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="inline-flex min-w-0 items-center gap-2">
        {icon}
        <span className="truncate font-medium text-foreground">{label}</span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
        {value}
        <ChevronRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
      </span>
    </button>
  );
}

function formatServerSummaryAriaLabel(
  serverLabel: string,
  serverData: ServerStatusData,
  gt: ReturnType<typeof useGT>,
): string {
  if (serverData.hasErrorWithoutData) {
    return gt("{server}: status unavailable", { server: serverLabel });
  }
  const cpuText = serverData.summary.cpu === null ? "–" : `${serverData.summary.cpu}%`;
  const memoryText = serverData.summary.memory === null ? "–" : `${serverData.summary.memory}%`;
  return serverData.summary.cpuHot
    ? gt("{server}: CPU {cpu}, memory {memory}", {
        server: serverLabel,
        cpu: cpuText,
        memory: memoryText,
      })
    : gt("{server}: memory {memory}", { server: serverLabel, memory: memoryText });
}

function CollapsedStatusSummary({
  usageData,
  serverData,
  onOpenUsage,
  onOpenServer,
}: Pick<CollapsedStatusMenuProps, "usageData" | "serverData"> & {
  readonly onOpenUsage: () => void;
  readonly onOpenServer: () => void;
}) {
  const gt = useGT();
  const usageAriaLabel = useModelUsageAriaLabel(usageData.windows);
  const usageUnavailable = Boolean(usageData.instanceLimits?.unavailable);
  const usageLabel = usageData.modelName ?? gt("Model usage");
  const usageRowAriaLabel =
    usageData.windows.length > 0
      ? gt("{model}, {summary}", { model: usageLabel, summary: usageAriaLabel })
      : usageUnavailable
        ? gt("{model}: usage limits unavailable", { model: usageLabel })
        : gt("{model}: no quota reported", { model: usageLabel });
  const serverLabel =
    serverData?.config?.hostname ?? serverData?.config?.environment.label ?? gt("Server status");
  return (
    <div className="grid gap-1">
      <SummaryRow
        icon={<GaugeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
        label={usageLabel}
        ariaLabel={usageRowAriaLabel}
        value={
          usageData.windows.length > 0 ? (
            <ModelUsageQuotaNumbers display={usageData.display} compactResponsive={false} />
          ) : usageUnavailable ? (
            <span className="text-muted-foreground">
              {gt("Unavailable", { $context: "quota limits fetch failed" })}
            </span>
          ) : (
            <span className="text-muted-foreground">
              {gt("No quota", { $context: "no quota windows reported for model" })}
            </span>
          )
        }
        onClick={onOpenUsage}
      />
      {serverData !== null ? (
        <SummaryRow
          icon={
            serverData.hasErrorWithoutData ? (
              <AlertCircleIcon aria-hidden className="size-3.5 shrink-0 text-error-foreground" />
            ) : (
              <ServerIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            )
          }
          label={serverLabel}
          ariaLabel={formatServerSummaryAriaLabel(serverLabel, serverData, gt)}
          value={
            serverData.hasErrorWithoutData ? (
              <span className="text-error-foreground">
                <T>Status unavailable</T>
              </span>
            ) : (
              <ServerLoadInline summary={serverData.summary} />
            )
          }
          onClick={onOpenServer}
        />
      ) : null}
    </div>
  );
}

function resolveAlertTone(
  usageData: ResolvedModelUsageData,
  serverData: ServerStatusData | null,
): "error" | "warning" | null {
  const serverAlert =
    serverData !== null && (serverData.summary.isHot || serverData.error !== null);
  if (usageData.tone === "error" || serverAlert) return "error";
  if (usageData.tone === "warning") return "warning";
  return null;
}

function CollapsedStatusDetail({
  view,
  environmentId,
  model,
  usageData,
  serverData,
  onBack,
}: Omit<CollapsedStatusMenuProps, "onServerDetailOpenChange"> & {
  readonly view: Exclude<CollapsedMenuView, "summary">;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  return (
    <div>
      <div className="mb-3 border-b pb-2">
        <Button variant="ghost-muted" size="xs" onClick={onBack}>
          <ArrowLeftIcon aria-hidden />
          {gt("Back", { $context: "navigation button returning to summary view" })}
        </Button>
      </div>
      {view === "usage" ? (
        <ModelUsageStatusBody
          environmentId={environmentId}
          provider={usageData.provider}
          providerName={usageData.providerName}
          model={model}
          quota={{
            windows: usageData.windows,
            instanceLimits: usageData.instanceLimits,
            now: usageData.now,
          }}
        />
      ) : serverData !== null ? (
        <ServerStatusPopupBody data={serverData} />
      ) : null}
    </div>
  );
}

export function CollapsedStatusMenu(props: CollapsedStatusMenuProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<CollapsedMenuView>("summary");
  const alertTone = resolveAlertTone(props.usageData, props.serverData);
  const label =
    alertTone === "error"
      ? gt("Status menu: alert")
      : alertTone === "warning"
        ? gt("Status menu: attention needed")
        : gt("Status menu");

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setView("summary");
      props.onServerDetailOpenChange(false);
    }
  };
  const openServer = () => {
    setView("server");
    props.onServerDetailOpenChange(true);
    props.serverData?.refresh();
  };
  const goBack = () => {
    setView("summary");
    props.onServerDetailOpenChange(false);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={<Button variant="ghost-muted" size="icon-xs" />}
        aria-label={label}
        title={label}
      >
        <EllipsisIcon aria-hidden />
        {alertTone !== null ? (
          <span
            aria-hidden
            data-status-alert={alertTone}
            className={cn(
              "pointer-events-none absolute top-0.5 right-0.5 size-1.5 rounded-full ring-2 ring-background",
              alertTone === "error" ? "bg-error" : "bg-warning",
            )}
          />
        ) : null}
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" aria-label={label}>
        {open && view === "summary" ? (
          <CollapsedStatusSummary
            usageData={props.usageData}
            serverData={props.serverData}
            onOpenUsage={() => setView("usage")}
            onOpenServer={openServer}
          />
        ) : null}
        {open && view !== "summary" ? (
          <CollapsedStatusDetail
            environmentId={props.environmentId}
            model={props.model}
            usageData={props.usageData}
            serverData={props.serverData}
            view={view}
            onBack={goBack}
          />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
