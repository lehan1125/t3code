import type {
  AntigravitySettings,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import {
  clampPercent,
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";

import {
  antigravityUsageEnvironment,
  resolveAntigravityCaBundle,
} from "./antigravityAuthSupport.ts";
import type { AntigravityInstallationError } from "./AntigravityInstallation.ts";

/** The first release with `agy usage`. */
const ANTIGRAVITY_USAGE_MIN_VERSION = "1.5.22";

const UPDATE_MESSAGE = `Update Antigravity to ${ANTIGRAVITY_USAGE_MIN_VERSION} or newer to see limits.`;
const SIGN_IN_MESSAGE = "Sign in with Google to see Antigravity limits.";
const FAILED_MESSAGE = "Could not read Antigravity limits. Refresh usage to retry.";
const USAGE_TIMEOUT = "30 seconds";
const FORCE_KILL_AFTER = "1 second";
const MAX_STDOUT_BYTES = 256 * 1024;
const MAX_STDERR_BYTES = 16 * 1024;
const TOKEN_FILE = "antigravity-oauth-token";

const UsageBucket = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  window: Schema.optional(Schema.String),
  remaining_fraction: Schema.optional(Schema.Number),
  reset_time: Schema.optional(Schema.String),
});

const UsageOutput = Schema.Struct({
  status: Schema.String,
  command: Schema.Struct({
    name: Schema.Literal("usage"),
    data: Schema.Struct({
      groups: Schema.Array(
        Schema.Struct({
          name: Schema.optional(Schema.String),
          buckets: Schema.optional(Schema.Array(UsageBucket)),
        }),
      ),
    }),
  }),
});
const decodeUsageOutput = Schema.decodeUnknownOption(Schema.fromJsonString(UsageOutput));

const WINDOWS = new Map<
  string,
  {
    kind: ServerProviderUsageWindow["kind"];
    label: string;
    mins: number;
  }
>([
  ["5h", { kind: "session", label: "5-hour", mins: 5 * 60 }],
  ["weekly", { kind: "weekly", label: "Weekly", mins: 7 * 24 * 60 }],
]);

/** Maps `agy usage --json` output; groups such as Gemini and Claude/GPT are metered apart. */
function antigravityUsageOutputToLimits(
  stdout: string,
  checkedAt: string,
): ServerProviderUsageLimits {
  const decoded = decodeUsageOutput(stdout.trim());
  if (Option.isNone(decoded) || decoded.value.status !== "SUCCESS") {
    return makeUnavailableUsageLimits({
      checkedAt,
      reason: "probeFailed",
      message: FAILED_MESSAGE,
    });
  }
  const windows: ServerProviderUsageWindow[] = [];
  for (const group of decoded.value.command.data.groups) {
    for (const bucket of group.buckets ?? []) {
      const id = bucket.id.trim();
      const fraction = bucket.remaining_fraction;
      if (!id || fraction === undefined || !Number.isFinite(fraction)) continue;
      const window = WINDOWS.get(bucket.window ?? "");
      const resetText = bucket.reset_time ?? "";
      const reset = DateTime.make(/(?:Z|[+-]\d{2}:?\d{2})$/iu.test(resetText) ? resetText : "");
      // An untouched bucket reports the Unix epoch: its window has not started.
      const resetsAt =
        Option.isSome(reset) && DateTime.toEpochMillis(reset.value) > 0
          ? DateTime.formatIso(reset.value)
          : undefined;
      windows.push({
        id,
        kind: window?.kind ?? "other",
        label: `${group.name?.trim() || "Antigravity"} · ${window?.label ?? (bucket.name?.trim() || "Quota")}`,
        usedPercent: clampPercent((1 - fraction) * 100),
        ...(resetsAt ? { resetsAt } : {}),
        ...(window ? { windowDurationMins: window.mins } : {}),
      });
    }
  }
  return windows.length > 0
    ? makeUsageLimits({ checkedAt, windows })
    : makeUnavailableUsageLimits({
        checkedAt,
        reason: "probeFailed",
        message: "Antigravity did not return usable quota information.",
      });
}

interface AntigravityUsageProbeInput {
  readonly profileDirectory: string;
  readonly runtimeTempDirectory: string;
  readonly authMethod: AntigravitySettings["authMethod"];
  readonly environment: NodeJS.ProcessEnv;
  /** The executable sessions use, held for the duration of the read. */
  readonly executable: Effect.Effect<
    { readonly executablePath: string; readonly version: string | null },
    AntigravityInstallationError,
    Scope.Scope
  >;
}

const prepareUsageHome = Effect.fn("AntigravityUsage.prepareHome")(
  function* (input: { readonly tokenPath: string; readonly runtimeTempDirectory: string }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    // agy reads from its CLI home instead of the ACP profile. Keep the copy scoped to this process.
    yield* fs.makeDirectory(input.runtimeTempDirectory, { recursive: true, mode: 0o700 });
    const home = yield* fs.makeTempDirectoryScoped({
      directory: input.runtimeTempDirectory,
      prefix: "usage-",
    });
    const tokenDirectory = path.join(home, ".gemini", "antigravity-cli");
    yield* fs.makeDirectory(tokenDirectory, { recursive: true, mode: 0o700 });
    const usageTokenPath = path.join(tokenDirectory, TOKEN_FILE);
    yield* fs.copyFile(input.tokenPath, usageTokenPath);
    if (platform !== "win32") yield* fs.chmod(usageTokenPath, 0o600);
    return home;
  },
  Effect.mapError(() => "Could not prepare the private Antigravity usage profile."),
);

const runUsage = Effect.fn("AntigravityUsage.run")(function* (input: {
  readonly executablePath: string;
  readonly tokenPath: string;
  readonly runtimeTempDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly caBundlePath: string | undefined;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const usageHome = yield* prepareUsageHome(input);
  const child = yield* spawner.spawn(
    ChildProcess.make(input.executablePath, ["usage", "--json"], {
      cwd: usageHome,
      env: antigravityUsageEnvironment(input.environment, usageHome, input.caBundlePath),
      extendEnv: false,
      shell: false,
      stdin: "ignore",
      forceKillAfter: FORCE_KILL_AFTER,
    }),
  );
  return yield* Effect.all(
    [
      collectUint8StreamText({ stream: child.stdout, maxBytes: MAX_STDOUT_BYTES }),
      collectUint8StreamText({ stream: child.stderr, maxBytes: MAX_STDERR_BYTES }),
      child.exitCode,
    ],
    { concurrency: "unbounded" },
  );
});

const unavailable = (checkedAt: string, message?: string) =>
  makeUnavailableUsageLimits({
    checkedAt,
    reason: "unsupported",
    ...(message ? { message } : {}),
  });

const readUsage = Effect.fn("AntigravityUsage.read")(function* (
  input: AntigravityUsageProbeInput,
  caBundlePath: string | undefined,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  if (input.authMethod !== "oauth-personal" && input.authMethod !== "oauth-business") {
    return unavailable(checkedAt);
  }
  const tokenPath = path.join(input.profileDirectory, "antigravity-acp", TOKEN_FILE);
  if (!(yield* fs.exists(tokenPath))) return unavailable(checkedAt, SIGN_IN_MESSAGE);
  const executable = yield* input.executable;
  if (
    executable.version !== null &&
    compareSemverVersions(executable.version, ANTIGRAVITY_USAGE_MIN_VERSION) < 0
  )
    return unavailable(checkedAt, UPDATE_MESSAGE);

  const [stdout, stderr, exitCode] = yield* runUsage({
    executablePath: executable.executablePath,
    tokenPath,
    runtimeTempDirectory: input.runtimeTempDirectory,
    environment: input.environment,
    caBundlePath,
  });
  if (stdout.truncated || stderr.truncated || stdout.invalidUtf8) {
    return makeUnavailableUsageLimits({
      checkedAt,
      reason: "probeFailed",
      message: "Antigravity returned invalid or oversized usage output.",
    });
  }
  if (Number(exitCode) === 0) return antigravityUsageOutputToLimits(stdout.text, checkedAt);
  if (/please sign in/i.test(stderr.text)) return unavailable(checkedAt, SIGN_IN_MESSAGE);
  // A PATH or custom executable has no known version until it rejects the subcommand.
  if (/unexpected argument "usage"/.test(stderr.text)) {
    return unavailable(checkedAt, UPDATE_MESSAGE);
  }
  return yield* Effect.logWarning("Antigravity usage read failed.", {
    exitCode: Number(exitCode),
  }).pipe(
    Effect.as(
      makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed", message: FAILED_MESSAGE }),
    ),
  );
});

export const makeAntigravityUsageProbe = Effect.fn("makeAntigravityUsageProbe")(function* (
  input: AntigravityUsageProbeInput,
) {
  const platform = yield* HostProcess.Platform;
  const caBundlePath = yield* resolveAntigravityCaBundle(platform, input.environment);
  const context = Context.pick(
    FileSystem.FileSystem,
    Path.Path,
    ChildProcessSpawner.ChildProcessSpawner,
  )(
    yield* Effect.context<
      FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
    >(),
  );
  return readUsage(input, caBundlePath).pipe(
    Effect.scoped,
    Effect.provideContext(context),
    Effect.provideService(HostProcess.Platform, platform),
    Effect.timeoutOrElse({
      duration: USAGE_TIMEOUT,
      orElse: () => Effect.fail("Antigravity did not return usage within 30 seconds."),
    }),
    Effect.catch((cause) =>
      Effect.map(DateTime.now, (now) =>
        makeUnavailableUsageLimits({
          checkedAt: DateTime.formatIso(now),
          reason: "probeFailed",
          message: typeof cause === "string" ? cause : FAILED_MESSAGE,
        }),
      ),
    ),
  );
});
