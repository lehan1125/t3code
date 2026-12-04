import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type HostResourcesSnapshot,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { CpuIcon, MemoryStickIcon, ServerIcon } from "lucide-react";
import { useState } from "react";

import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useNowSecond } from "~/hooks/useNowSecond";
import { useEnvironmentQuery, useEnvironmentQueryRefresh } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";

const GIB = 1024 ** 3;
const CLOSED_INTERVAL_MS = 10_000;
const OPEN_INTERVAL_MS = 5_000;
const WARNING = 80;
const CRITICAL = 95;

function percentage(used: number, total: number) {
  return total > 0 ? Math.round((used / total) * 100) : 0;
}

function tone(percent: number | null) {
  return percent === null
    ? "text-muted-foreground"
    : percent >= CRITICAL
      ? "text-destructive"
      : percent >= WARNING
        ? "text-warning-foreground"
        : "text-foreground";
}

function barTone(percent: number) {
  return percent >= CRITICAL ? "bg-destructive" : percent >= WARNING ? "bg-warning" : "bg-primary";
}

function Metric({
  label,
  value,
  percent,
}: {
  label: string;
  value: string;
  percent: number | null;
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
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={`h-full rounded-full ${barTone(percent)}`}
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
    </div>
  );
}

function UpdatedAt({ sampledAt }: { sampledAt: number }) {
  const now = useNowSecond();
  const gt = useGT();
  const seconds = Math.max(0, Math.floor((now - sampledAt) / 1000));
  return (
    <span>
      {seconds < 1 ? gt("Updated just now") : gt("Updated {seconds} seconds ago", { seconds })}
    </span>
  );
}

function ServerDetails({ snapshot }: { snapshot: HostResourcesSnapshot }) {
  const gt = useGT();
  const memoryUsed = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const diskUsed = snapshot.disk ? snapshot.disk.totalBytes - snapshot.disk.availableBytes : null;
  const uptime = snapshot.uptimeSeconds;
  const days = uptime === undefined ? 0 : Math.floor(uptime / 86400);
  const hours = uptime === undefined ? 0 : Math.floor((uptime % 86400) / 3600);
  return (
    <div className="mt-4 space-y-4">
      <Metric
        label={gt("CPU")}
        value={
          snapshot.cpuUtilization === null
            ? "–"
            : gt("{percent}% · {count} cores", {
                percent: Math.round(snapshot.cpuUtilization * 100),
                count: snapshot.cpuCount,
              })
        }
        percent={
          snapshot.cpuUtilization === null ? null : Math.round(snapshot.cpuUtilization * 100)
        }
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

function ActiveServerStatus({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const atom = serverEnvironment.hostResources({ environmentId, input: {} });
  const query = useEnvironmentQuery(atom, messages);
  const control = useEnvironmentQueryRefresh(atom);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const refresh = () => {
    if (!control.isPending()) control.refresh();
  };
  useLiveRefresh(refresh, {
    key: `server-status:${environmentId}`,
    intervalMs: open ? OPEN_INTERVAL_MS : CLOSED_INTERVAL_MS,
    minIntervalMs: open ? OPEN_INTERVAL_MS : CLOSED_INTERVAL_MS,
  });
  const cpu =
    query.data?.cpuUtilization == null ? null : Math.round(query.data.cpuUtilization * 100);
  const memory = query.data
    ? percentage(
        query.data.totalMemoryBytes - query.data.availableMemoryBytes,
        query.data.totalMemoryBytes,
      )
    : null;
  const cpuText = cpu === null ? "–" : `${cpu}%`;
  const memoryText = memory === null ? "–" : `${memory}%`;
  const label =
    query.error && !query.data
      ? gt("Server status unavailable")
      : gt("Server status: CPU {cpu}, memory {memory}", { cpu: cpuText, memory: memoryText });
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) refresh();
      }}
    >
      <PopoverTrigger
        render={<Button variant="ghost-muted" size="compact" />}
        aria-label={label}
        title={label}
      >
        <span
          className={`inline-flex @sm:hidden ${tone(cpu === null ? memory : Math.max(cpu, memory ?? cpu))}`}
        >
          <ServerIcon aria-hidden />
        </span>
        <span className="inline-flex items-center gap-1.5 @max-sm:hidden">
          {query.error && !query.data ? (
            <T>Status unavailable</T>
          ) : (
            <>
              <span className={`inline-flex items-center gap-1 tabular-nums ${tone(cpu)}`}>
                <CpuIcon aria-hidden />
                {cpuText}
              </span>
              <span className={`inline-flex items-center gap-1 tabular-nums ${tone(memory)}`}>
                <MemoryStickIcon aria-hidden />
                {memoryText}
              </span>
            </>
          )}
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <PopoverTitle>
          <T>Server status</T>
        </PopoverTitle>
        {config ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {config.hostname ?? config.environment.label} · {config.environment.platform.os} ·{" "}
            {config.environment.platform.arch} · T3 Code v{config.environment.serverVersion}
          </p>
        ) : null}
        {query.error ? (
          <div role="alert" className="mt-3 space-y-2 text-xs text-destructive">
            <p>{query.error}</p>
            <Button size="xs" variant="outline" onClick={refresh}>
              <T>Retry</T>
            </Button>
          </div>
        ) : null}
        {query.data ? (
          <ServerDetails snapshot={query.data} />
        ) : query.error ? null : (
          <div className="mt-4 space-y-3" role="status" aria-busy="true">
            <span className="sr-only">
              <T>Loading server status…</T>
            </span>
            <div className="h-6 rounded bg-muted" />
            <div className="h-6 rounded bg-muted" />
            <div className="h-6 rounded bg-muted" />
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}

export function ServerStatus({ environmentId }: { environmentId: EnvironmentId }) {
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  return canRead ? <ActiveServerStatus key={environmentId} environmentId={environmentId} /> : null;
}
