import type { HostResourcesSnapshot, ServerConfig } from "@t3tools/contracts";
import { T, useGT } from "gt-react";

import { useNowSecond } from "~/hooks/useNowSecond";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { PopoverTitle } from "../ui/popover";
import type { ServerLoadSummary } from "./ServerStatus.logic";

const GIB = 1024 ** 3;
const PERCENT_SCALE = 100;
const MS_PER_SECOND = 1_000;
const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_HOUR = 3_600;
const WARNING = 80;
const CRITICAL = 95;

export interface ServerStatusData {
  readonly snapshot: HostResourcesSnapshot | null;
  readonly error: string | null;
  readonly config: ServerConfig | null;
  readonly summary: ServerLoadSummary;
  readonly hasErrorWithoutData: boolean;
  readonly refresh: () => void;
}

function percentage(used: number, total: number): number {
  return total > 0 ? Math.round((used / total) * PERCENT_SCALE) : 0;
}

function barTone(percent: number): string {
  return percent >= CRITICAL ? "bg-destructive" : percent >= WARNING ? "bg-warning" : "bg-primary";
}

function Metric({
  label,
  value,
  percent,
}: {
  readonly label: string;
  readonly value: string;
  readonly percent: number | null;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">{value}</span>
      </div>
      {percent === null ? null : (
        <div
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={PERCENT_SCALE}
          aria-valuenow={percent}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn("h-full rounded-full", barTone(percent))}
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
    </div>
  );
}

function UpdatedAt({ sampledAt }: { readonly sampledAt: number }) {
  const now = useNowSecond();
  const gt = useGT();
  const seconds = Math.max(0, Math.floor((now - sampledAt) / MS_PER_SECOND));
  return (
    <span>
      {seconds < 1 ? gt("Updated just now") : gt("Updated {seconds} seconds ago", { seconds })}
    </span>
  );
}

function ServerDetailsMetrics({ snapshot }: { readonly snapshot: HostResourcesSnapshot }) {
  const gt = useGT();
  const memoryUsed = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const diskUsed = snapshot.disk ? snapshot.disk.totalBytes - snapshot.disk.availableBytes : null;
  const cpuPercent =
    snapshot.cpuUtilization === null ? null : Math.round(snapshot.cpuUtilization * PERCENT_SCALE);
  return (
    <>
      <Metric
        label={gt("CPU")}
        value={
          cpuPercent === null
            ? "–"
            : gt("{percent}% · {count} cores", { percent: cpuPercent, count: snapshot.cpuCount })
        }
        percent={cpuPercent}
      />
      <Metric
        label={gt("Memory")}
        value={gt("{used} GiB / {total} GiB", {
          used: (memoryUsed / GIB).toFixed(1),
          total: (snapshot.totalMemoryBytes / GIB).toFixed(1),
        })}
        percent={percentage(memoryUsed, snapshot.totalMemoryBytes)}
      />
      <div className="space-y-1">
        <Metric
          label={gt("Disk")}
          value={
            snapshot.disk && diskUsed !== null
              ? gt("{used} GiB / {total} GiB", {
                  used: (diskUsed / GIB).toFixed(1),
                  total: (snapshot.disk.totalBytes / GIB).toFixed(1),
                })
              : "–"
          }
          percent={
            snapshot.disk && diskUsed !== null
              ? percentage(diskUsed, snapshot.disk.totalBytes)
              : null
          }
        />
        <p className="text-xs text-muted-foreground">
          <T>Home directory volume; the workspace may be on another volume.</T>
        </p>
      </div>
    </>
  );
}

function ServerDetails({ snapshot }: { readonly snapshot: HostResourcesSnapshot }) {
  const gt = useGT();
  const uptime = snapshot.uptimeSeconds;
  const days = uptime === undefined ? 0 : Math.floor(uptime / SECONDS_PER_DAY);
  const hours =
    uptime === undefined ? 0 : Math.floor((uptime % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  return (
    <div className="mt-4 space-y-4">
      <ServerDetailsMetrics snapshot={snapshot} />
      <dl className="space-y-2 text-xs">
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">
            <T>Load average (1/5/15 min)</T>
          </dt>
          <dd className="tabular-nums">
            {snapshot.loadAverage?.map((value) => value.toFixed(2)).join(" · ") ?? "–"}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">
            <T>Uptime</T>
          </dt>
          <dd className="tabular-nums">
            {uptime === undefined ? "–" : gt("{days} days {hours} hours", { days, hours })}
          </dd>
        </div>
      </dl>
      {snapshot.disk === undefined ||
      snapshot.uptimeSeconds === undefined ||
      snapshot.loadAverage === undefined ? (
        <p className="text-xs text-muted-foreground">
          <T>Some details are unavailable or unsupported by this server.</T>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        <UpdatedAt sampledAt={snapshot.sampledAt} /> · <T>Refreshes every 5 seconds</T>
      </p>
    </div>
  );
}

export function ServerStatusPopupBody({ data }: { readonly data: ServerStatusData }) {
  return (
    <>
      <PopoverTitle>
        <T>Server status</T>
      </PopoverTitle>
      {data.config ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {data.config.hostname ?? data.config.environment.label} ·{" "}
          {data.config.environment.platform.os} · {data.config.environment.platform.arch} · T3 Code
          v{data.config.environment.serverVersion}
        </p>
      ) : null}
      {data.error ? (
        <div role="alert" className="mt-3 space-y-2 text-xs text-destructive">
          <p>{data.error}</p>
          <Button size="xs" variant="outline" onClick={data.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      {data.snapshot ? (
        <ServerDetails snapshot={data.snapshot} />
      ) : data.error ? null : (
        <div className="mt-4 space-y-3" role="status" aria-busy="true">
          <span className="sr-only">
            <T>Loading server status…</T>
          </span>
          <div className="h-6 rounded bg-muted" />
          <div className="h-6 rounded bg-muted" />
          <div className="h-6 rounded bg-muted" />
        </div>
      )}
    </>
  );
}
