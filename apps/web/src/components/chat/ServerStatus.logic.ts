import type { HostResourcesSnapshot } from "@t3tools/contracts";

export const SERVER_HOT_PERCENT = 90;

const PERCENT_SCALE = 100;
const SERVER_HOT_RATIO = SERVER_HOT_PERCENT / PERCENT_SCALE;

export interface ServerLoadSummary {
  readonly cpu: number | null;
  readonly memory: number | null;
  readonly cpuHot: boolean;
  readonly memoryHot: boolean;
  readonly isHot: boolean;
}

export function resolveServerLoadSummary(
  snapshot: HostResourcesSnapshot | null,
): ServerLoadSummary {
  if (snapshot === null) {
    return { cpu: null, memory: null, cpuHot: false, memoryHot: false, isHot: false };
  }
  const cpuRatio = snapshot.cpuUtilization;
  const cpu =
    cpuRatio === null
      ? null
      : Math.max(0, Math.min(PERCENT_SCALE, Math.round(cpuRatio * PERCENT_SCALE)));
  const memoryUsed = Math.max(0, snapshot.totalMemoryBytes - snapshot.availableMemoryBytes);
  const memoryRatio = snapshot.totalMemoryBytes > 0 ? memoryUsed / snapshot.totalMemoryBytes : null;
  const memory =
    memoryRatio === null
      ? null
      : Math.max(0, Math.min(PERCENT_SCALE, Math.round(memoryRatio * PERCENT_SCALE)));
  const cpuHot = cpuRatio !== null && cpuRatio >= SERVER_HOT_RATIO;
  const memoryHot = memoryRatio !== null && memoryRatio >= SERVER_HOT_RATIO;
  return {
    cpu,
    memory,
    cpuHot,
    memoryHot,
    isHot: cpuHot || memoryHot,
  };
}
