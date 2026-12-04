import { assert, describe, it } from "@effect/vitest";
import type * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Tests mock the native statfs call.
import type * as NodeFSP from "node:fs/promises";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as PlatformError from "effect/PlatformError";
import { ChildProcessSpawner } from "effect/process";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

import * as HostResources from "./HostResources.ts";

// An 8-CPU host; every cpus() call advances each CPU by 100 ms at `host.busy` utilization.
const host = vi.hoisted(() => ({
  busy: 0,
  reads: 0,
  diskError: false,
  diskHangs: false,
  diskReads: 0,
  diskAwaitCount: undefined as (() => number) | undefined,
  resolveDisk: undefined as
    | ((value: { blocks: number; bavail: number; bsize: number }) => void)
    | undefined,
  rejectDisk: undefined as ((reason: Error) => void) | undefined,
}));
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof NodeFSP>()),
  statfs: () => {
    host.diskReads++;
    if (host.diskHangs) {
      class TrackedDiskRead extends Promise<{ blocks: number; bavail: number; bsize: number }> {}
      const pending = new TrackedDiskRead((resolve, reject) => {
        host.resolveDisk = resolve;
        host.rejectDisk = reject;
      });
      const thenSpy = vi.spyOn(pending, "then");
      host.diskAwaitCount = () => thenSpy.mock.calls.length;
      return pending;
    }
    return host.diskError
      ? Promise.reject(new Error("disk unavailable"))
      : Promise.resolve({ blocks: 100, bavail: 40, bsize: 4096 });
  },
}));
vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeOS>();
  return {
    ...actual,
    totalmem: () => 4 * 1024 ** 3,
    uptime: () => 1234.75,
    loadavg: () => [0.25, 0.5, 1],
    cpus: () => {
      const elapsed = 100 * host.reads++;
      const times = {
        user: elapsed * host.busy,
        nice: 0,
        sys: 0,
        idle: elapsed * (1 - host.busy),
        irq: 0,
      };
      return Array.from({ length: 8 }, () => ({ model: "test", speed: 1, times }));
    },
  };
});
const setup = (busy = 0) => {
  host.busy = busy;
  host.reads = 0;
  host.diskError = false;
  host.diskHangs = false;
  host.diskReads = 0;
  host.diskAwaitCount = undefined;
  host.resolveDisk = undefined;
  host.rejectDisk = undefined;
};

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
const cgroup = "/sys/fs/cgroup/t3.slice/server.scope";
const unlimitedCgroup = {
  "/proc/self/cgroup": ["0::/t3.slice/server.scope\n"],
  "/proc/meminfo": [`MemTotal: ${4 * 1024 * 1024} kB\nMemAvailable: ${2 * 1024 * 1024} kB\n`],
  [`${cgroup}/cpu.max`]: ["max 100000\n"],
  [`${cgroup}/cpu.stat`]: ["usage_usec 5000000\n"],
  [`${cgroup}/memory.max`]: ["max\n"],
  [`${cgroup}/memory.current`]: [`${600 * MiB}\n`],
  [`${cgroup}/memory.stat`]: [`anon ${450 * MiB}\ninactive_file ${100 * MiB}\n`],
};

// Each path serves its values in order and repeats the last one.
const linuxHost = (
  files: Record<string, ReadonlyArray<string>>,
  platform: NodeJS.Platform = "linux",
) => {
  const reads = new Map<string, number>();
  return HostResources.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        FileSystem.layerNoop({
          readFileString: (path) => {
            const values = files[path];
            if (!values) {
              return Effect.fail(
                PlatformError.systemError({
                  _tag: "NotFound",
                  module: "FileSystem",
                  method: "readFileString",
                  pathOrDescriptor: path,
                }),
              );
            }
            const index = reads.get(path) ?? 0;
            reads.set(path, index + 1);
            return Effect.succeed(values[Math.min(index, values.length - 1)]!);
          },
        }),
        Layer.succeed(HostProcess.Platform, platform),
        Layer.succeed(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(() => Effect.die("HostResources spawned on linux")),
        ),
      ),
    ),
  );
};

const read = Effect.gen(function* () {
  const host = yield* HostResources.HostResources;
  const fiber = yield* Effect.forkChild(host.read);
  yield* TestClock.adjust("200 millis");
  return yield* Fiber.join(fiber);
});

describe("HostResources.layer", () => {
  it.effect("reports integer uptime, load and home-volume capacity", () =>
    Effect.gen(function* () {
      setup();
      const snapshot = yield* read;
      assert.strictEqual(snapshot.uptimeSeconds, 1234);
      assert.deepStrictEqual(snapshot.loadAverage, [0.25, 0.5, 1]);
      assert.deepStrictEqual(snapshot.disk, { totalBytes: 409600, availableBytes: 163840 });
    }).pipe(Effect.provide(linuxHost(unlimitedCgroup))),
  );

  it.effect("retains CPU and memory when home-volume sampling fails", () =>
    Effect.gen(function* () {
      setup(0.25);
      host.diskError = true;
      const snapshot = yield* read;
      assert.strictEqual(snapshot.disk, undefined);
      assert.closeTo(snapshot.cpuUtilization ?? Number.NaN, 0.25, 1e-9);
      assert.strictEqual(snapshot.availableMemoryBytes, 2 * GiB);
    }).pipe(Effect.provide(linuxHost(unlimitedCgroup))),
  );

  it.effect("times out a stalled home-volume read", () =>
    Effect.gen(function* () {
      setup();
      host.diskHangs = true;
      const service = yield* HostResources.HostResources;
      const fiber = yield* Effect.forkChild(service.read);
      yield* TestClock.adjust("200 millis");
      yield* TestClock.adjust("1 second");
      const snapshot = yield* Fiber.join(fiber);
      assert.strictEqual(snapshot.disk, undefined);
      assert.strictEqual(snapshot.cpuCount, 8);
    }).pipe(Effect.provide(linuxHost(unlimitedCgroup))),
  );

  it.effect.each(["resolve", "reject"] as const)(
    "does not re-await a timed-out disk read and retries after %s",
    (outcome) => {
      const warnings: string[] = [];
      return Effect.gen(function* () {
        setup(0.25);
        host.diskHangs = true;
        const service = yield* HostResources.HostResources;
        let initialAwaits = 0;
        for (let sample = 0; sample < 3; sample++) {
          const fiber = yield* Effect.forkChild(service.read);
          yield* TestClock.adjust("200 millis");
          if (sample === 0) yield* TestClock.adjust("1 second");
          const snapshot = yield* Fiber.join(fiber);
          assert.strictEqual(snapshot.disk, undefined);
          assert.closeTo(snapshot.cpuUtilization ?? Number.NaN, 0.25, 1e-9);
          assert.strictEqual(snapshot.availableMemoryBytes, 2 * GiB);
          assert.strictEqual(host.diskReads, 1);
          const awaitCount = host.diskAwaitCount!();
          if (sample === 0) {
            initialAwaits = awaitCount;
            assert.isAbove(initialAwaits, 0);
            assert.deepStrictEqual(warnings, ["Could not read home volume capacity"]);
          }
          assert.strictEqual(awaitCount, initialAwaits);
          yield* TestClock.adjust("5 seconds");
        }
        host.diskHangs = false;
        if (outcome === "resolve") host.resolveDisk!({ blocks: 100, bavail: 40, bsize: 4096 });
        else host.rejectDisk!(new Error("disk unavailable"));
        yield* Effect.promise(() => Promise.resolve());
        const fiber = yield* Effect.forkChild(service.read);
        yield* TestClock.adjust("200 millis");
        const snapshot = yield* Fiber.join(fiber);
        assert.strictEqual(host.diskReads, 2);
        assert.deepStrictEqual(snapshot.disk, { totalBytes: 409600, availableBytes: 163840 });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            linuxHost(unlimitedCgroup),
            Logger.layer(
              [
                Logger.make(({ logLevel, message }) => {
                  if (logLevel === "Warn") warnings.push(String([message].flat()[0]));
                }),
              ],
              { mergeWithExisting: false },
            ),
          ),
        ),
      );
    },
  );

  it.effect("omits load averages on Windows", () =>
    Effect.gen(function* () {
      setup();
      const snapshot = yield* read;
      assert.strictEqual(snapshot.loadAverage, undefined);
      assert.strictEqual(snapshot.uptimeSeconds, 1234);
    }).pipe(Effect.provide(linuxHost({}, "win32"))),
  );
  it.effect("reports the CPU quota and usage of the server's cgroup", () =>
    Effect.gen(function* () {
      setup();
      const snapshot = yield* read;

      // One CPU of quota, 150 ms of it used during the 200 ms sample.
      assert.strictEqual(snapshot.cpuCount, 1);
      assert.strictEqual(snapshot.cpuUtilization, 0.75);
    }).pipe(
      Effect.provide(
        linuxHost({
          ...unlimitedCgroup,
          [`${cgroup}/cpu.max`]: ["100000 100000\n"],
          [`${cgroup}/cpu.stat`]: [
            "usage_usec 5000000\nuser_usec 4000000\nsystem_usec 1000000\n",
            "usage_usec 5150000\nuser_usec 4100000\nsystem_usec 1050000\n",
          ],
        }),
      ),
    ),
  );

  it.effect("reports memory against the server cgroup's memory.max", () =>
    Effect.gen(function* () {
      setup();
      const snapshot = yield* read;

      assert.strictEqual(snapshot.totalMemoryBytes, GiB);
      // 600 MiB charged, of which 100 MiB is reclaimable page cache.
      assert.strictEqual(snapshot.availableMemoryBytes, GiB - 500 * MiB);
    }).pipe(
      Effect.provide(
        linuxHost({
          ...unlimitedCgroup,
          [`${cgroup}/memory.max`]: [`${GiB}\n`],
        }),
      ),
    ),
  );

  it.effect("counts a busy host against an idle, quota-limited server cgroup", () =>
    Effect.gen(function* () {
      // Agents in sibling cgroups keep the host 90% busy; the server's own cgroup is idle.
      setup(0.9);
      const snapshot = yield* read;

      assert.strictEqual(snapshot.cpuCount, 2);
      // Only 0.8 of 8 host CPUs are free, which is 60% of the 2-CPU quota in use.
      assert.closeTo(snapshot.cpuUtilization ?? Number.NaN, 0.6, 1e-9);
    }).pipe(
      Effect.provide(
        linuxHost({
          ...unlimitedCgroup,
          [`${cgroup}/cpu.max`]: ["200000 100000\n"],
        }),
      ),
    ),
  );

  it.effect("samples the CPUs the server is pinned to by id, not by os.cpus() index", () =>
    Effect.gen(function* () {
      setup();
      const snapshot = yield* read;

      assert.strictEqual(snapshot.cpuCount, 1);
      assert.strictEqual(snapshot.cpuUtilization, 1);
    }).pipe(
      Effect.provide(
        linuxHost({
          ...unlimitedCgroup,
          "/proc/self/status": ["Name:\tnode\nCpus_allowed_list:\t4\n"],
          // CPU 1 is offline; the server's CPU 4 is saturated, everything else is idle.
          "/proc/stat": [0, 100].map((elapsed) =>
            [0, 2, 3, 4, 5, 6, 7]
              .map((id) =>
                id === 4
                  ? `cpu${id} ${elapsed} 0 0 0 0 0 0 0`
                  : `cpu${id} 0 0 0 ${elapsed} 0 0 0 0`,
              )
              .join("\n"),
          ),
        }),
      ),
    ),
  );

  it.effect("keeps host memory when the cgroup's memory.current is unreadable", () =>
    Effect.gen(function* () {
      setup();
      const snapshot = yield* read;

      assert.strictEqual(snapshot.totalMemoryBytes, 4 * GiB);
      assert.strictEqual(snapshot.availableMemoryBytes, 2 * GiB);
    }).pipe(
      Effect.provide(
        linuxHost({
          ...unlimitedCgroup,
          [`${cgroup}/memory.max`]: [`${GiB}\n`],
          [`${cgroup}/memory.current`]: [""],
        }),
      ),
    ),
  );

  it.effect("keeps host values when the cgroup has no limits", () =>
    Effect.gen(function* () {
      setup(0.25);
      const snapshot = yield* read;

      assert.strictEqual(snapshot.cpuCount, 8);
      assert.closeTo(snapshot.cpuUtilization ?? Number.NaN, 0.25, 1e-9);
      assert.strictEqual(snapshot.availableMemoryBytes, 2 * GiB);
    }).pipe(Effect.provide(linuxHost(unlimitedCgroup))),
  );

  it.effect("falls back to host load when the cgroup's cpu.stat is unreadable", () =>
    Effect.gen(function* () {
      setup(0.9);
      const snapshot = yield* read;

      assert.strictEqual(snapshot.cpuCount, 2);
      assert.closeTo(snapshot.cpuUtilization ?? Number.NaN, 0.6, 1e-9);
    }).pipe(
      Effect.provide(
        linuxHost({
          ...unlimitedCgroup,
          [`${cgroup}/cpu.max`]: ["200000 100000\n"],
          [`${cgroup}/cpu.stat`]: [""],
        }),
      ),
    ),
  );
});
