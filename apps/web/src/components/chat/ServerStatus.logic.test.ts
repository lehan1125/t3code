import type { HostResourcesSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveServerLoadSummary, SERVER_HOT_PERCENT } from "./ServerStatus.logic";

const TOTAL_MEMORY_BYTES = 16 * 1024 ** 3;

function makeSnapshot(overrides: Partial<HostResourcesSnapshot> = {}): HostResourcesSnapshot {
  return {
    sampledAt: 1_700_000_000_000,
    cpuUtilization: 0.42,
    cpuCount: 8,
    totalMemoryBytes: TOTAL_MEMORY_BYTES,
    availableMemoryBytes: Math.round(TOTAL_MEMORY_BYTES * 0.38),
    ...overrides,
  };
}

describe("resolveServerLoadSummary", () => {
  it("reports normal load below the hot threshold", () => {
    expect(SERVER_HOT_PERCENT).toBe(90);
    expect(resolveServerLoadSummary(makeSnapshot())).toEqual({
      cpu: 42,
      memory: 62,
      cpuHot: false,
      memoryHot: false,
      isHot: false,
    });
  });

  it("marks only memory hot when memory reaches 90% while CPU stays below 90%", () => {
    const snapshot = makeSnapshot({
      cpuUtilization: 0.89,
      availableMemoryBytes: Math.round(TOTAL_MEMORY_BYTES * 0.1),
    });
    expect(resolveServerLoadSummary(snapshot)).toEqual({
      cpu: 89,
      memory: 90,
      cpuHot: false,
      memoryHot: true,
      isHot: true,
    });
  });

  it("evaluates the 90% threshold against raw ratios without rounding up early, and clamps over-100% CPU", () => {
    const justBelow = resolveServerLoadSummary(
      makeSnapshot({
        cpuUtilization: 0.895,
        availableMemoryBytes: Math.round(TOTAL_MEMORY_BYTES * 0.104),
      }),
    );
    expect(justBelow).toEqual({
      cpu: 90,
      memory: 90,
      cpuHot: false,
      memoryHot: false,
      isHot: false,
    });

    const atThreshold = resolveServerLoadSummary(
      makeSnapshot({
        cpuUtilization: 0.9,
        availableMemoryBytes: Math.round(TOTAL_MEMORY_BYTES * 0.2),
      }),
    );
    expect(atThreshold).toEqual({
      cpu: 90,
      memory: 80,
      cpuHot: true,
      memoryHot: false,
      isHot: true,
    });

    const clampedCpu = resolveServerLoadSummary(
      makeSnapshot({
        cpuUtilization: 1.05,
        availableMemoryBytes: Math.round(TOTAL_MEMORY_BYTES * 0.5),
      }),
    );
    expect(clampedCpu).toEqual({
      cpu: 100,
      memory: 50,
      cpuHot: true,
      memoryHot: false,
      isHot: true,
    });
  });

  it("marks both CPU and memory hot when both reach 90%", () => {
    const snapshot = makeSnapshot({
      cpuUtilization: 0.96,
      availableMemoryBytes: Math.round(TOTAL_MEMORY_BYTES * 0.05),
    });
    expect(resolveServerLoadSummary(snapshot)).toEqual({
      cpu: 96,
      memory: 95,
      cpuHot: true,
      memoryHot: true,
      isHot: true,
    });
  });

  it("handles null cpuUtilization, null snapshot, and zero totalMemoryBytes", () => {
    expect(
      resolveServerLoadSummary(
        makeSnapshot({
          cpuUtilization: null,
          availableMemoryBytes: Math.round(TOTAL_MEMORY_BYTES * 0.08),
        }),
      ),
    ).toEqual({
      cpu: null,
      memory: 92,
      cpuHot: false,
      memoryHot: true,
      isHot: true,
    });

    expect(resolveServerLoadSummary(null)).toEqual({
      cpu: null,
      memory: null,
      cpuHot: false,
      memoryHot: false,
      isHot: false,
    });

    expect(
      resolveServerLoadSummary(
        makeSnapshot({
          cpuUtilization: 0.25,
          totalMemoryBytes: 0,
          availableMemoryBytes: 0,
        }),
      ),
    ).toEqual({
      cpu: 25,
      memory: null,
      cpuHot: false,
      memoryHot: false,
      isHot: false,
    });
  });
});
