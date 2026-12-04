import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as HostProcess from "@t3tools/shared/HostProcess";

import { makeAntigravityUsageProbe } from "./antigravityUsageLimits.ts";

// Recorded from `agy usage --json` 1.5.22 (descriptions trimmed).
const USAGE_OUTPUT = {
  conversation_id: "",
  status: "SUCCESS",
  response: "",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.4327886402606964,
              reset_time: "2026-12-08T06:54:52Z",
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0,
              reset_time: "2026-12-02T15:37:12-05:00",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z",
            },
          ],
        },
      ],
    },
  },
};

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

const probeWith = Effect.fn("probeWith")(function* (input: {
  readonly script: string;
  readonly version?: string | null;
  readonly signedIn?: boolean;
  readonly checkPrivateHome?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-usage-" });
  const profileDirectory = path.join(root, "profile");
  if (input.signedIn !== false) {
    yield* fs.makeDirectory(path.join(profileDirectory, "antigravity-acp"), { recursive: true });
    yield* fs.writeFileString(
      path.join(profileDirectory, "antigravity-acp", "antigravity-oauth-token"),
      "instance-token",
    );
  }
  const executablePath = path.join(root, "agy");
  const homeRecord = path.join(root, "usage-home-record");
  yield* fs.writeFileString(executablePath, `#!/bin/sh\n${input.script}\n`);
  yield* fs.chmod(executablePath, 0o755);
  const probe = yield* makeAntigravityUsageProbe({
    profileDirectory,
    runtimeTempDirectory: path.join(root, "runtime-tmp"),
    authMethod: "oauth-personal",
    environment: {
      PATH: "/usr/bin:/bin",
      HOME: root,
      USERPROFILE: root,
      gemini_home: root,
      GOOGLE_API_KEY: "ambient-key",
      USAGE_HOME_RECORD: homeRecord,
    },
    executable: Effect.succeed({
      executablePath,
      version: input.version === undefined ? "1.5.22" : input.version,
    }),
  });
  const limits = yield* probe;
  if (input.checkPrivateHome) {
    const privateHome = yield* fs.readFileString(homeRecord);
    expect(yield* fs.exists(privateHome)).toBe(false);
  }
  return limits;
});

// The fake agy is a POSIX shell script.
describe("Antigravity usage limits", () => {
  it.layer(NodeServices.layer)((it) => {
    it.effect("reads `agy usage --json` with the instance's sign-in", () =>
      Effect.gen(function* () {
        if (yield* HostProcess.isWindows) return;
        const limits = yield* probeWith({
          checkPrivateHome: true,
          script: [
            `[ "$1 $2" = "usage --json" ] || exit 9`,
            `[ "$(pwd -P)" = "$(cd "$HOME" && pwd -P)" ] && [ "$USERPROFILE" = "$HOME" ] || exit 8`,
            `[ "$TMPDIR" = "$HOME" ] || exit 8`,
            `[ -z "$gemini_home$GOOGLE_API_KEY" ] && [ -n "$SSH_CONNECTION" ] || exit 7`,
            `[ -n "$(find "$HOME" -prune -perm 0700)" ] || exit 6`,
            `[ -n "$(find "$HOME/.gemini/antigravity-cli/antigravity-oauth-token" -perm 0600)" ] || exit 5`,
            `[ "$(cat "$HOME/.gemini/antigravity-cli/antigravity-oauth-token")" = instance-token ] || exit 8`,
            `printf '%s' "$HOME" > "$USAGE_HOME_RECORD"`,
            `printf '%s' ${shellQuote(JSON.stringify(USAGE_OUTPUT))}`,
          ].join("\n"),
        });
        expect(limits.unavailable).toBeUndefined();
        expect(limits.windows).toEqual([
          {
            id: "3p-5h",
            kind: "session",
            label: "Claude and GPT models · 5-hour",
            usedPercent: 0,
            windowDurationMins: 300,
          },
          {
            id: "gemini-5h",
            kind: "session",
            label: "Gemini Models · 5-hour",
            usedPercent: 100,
            resetsAt: "2026-12-02T20:37:12.000Z",
            windowDurationMins: 300,
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini Models · Weekly",
            usedPercent: expect.closeTo(56.72, 2),
            resetsAt: "2026-12-08T06:54:52.000Z",
            windowDurationMins: 10080,
          },
        ]);
      }).pipe(Effect.scoped),
    );

    it.effect.each([
      {
        name: "a runtime older than 1.5.22",
        version: "1.5.21",
        script: "exit 9",
        expected: { reason: "unsupported", message: expect.stringContaining("1.5.22") },
      },
      {
        name: "an unversioned runtime without the subcommand",
        version: null,
        script: `echo 'Error: unexpected argument "usage".' >&2; exit 1`,
        expected: { reason: "unsupported", message: expect.stringContaining("1.5.22") },
      },
      {
        name: "a signed-out CLI",
        script: "echo 'Error: Please sign in to view account usage.' >&2; exit 1",
        expected: { reason: "unsupported", message: expect.stringContaining("Sign in") },
      },
      {
        name: "a failed read",
        script: "echo 'Error: network unreachable' >&2; exit 1",
        expected: { reason: "probeFailed" },
      },
      {
        name: "an unexpected payload",
        script: `echo '{"status":"SUCCESS","command":{"name":"usage","data":{}}}'`,
        expected: { reason: "probeFailed" },
      },
      {
        name: "a quota bucket with a blank ID",
        script: `echo '{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"buckets":[{"id":"  ","remaining_fraction":0.5}]}]}}}'`,
        expected: { reason: "probeFailed" },
      },
      {
        name: "valid JSON followed by output beyond the byte limit",
        script: `printf '%s' ${shellQuote(JSON.stringify(USAGE_OUTPUT))}; printf '%270000s' ' '`,
        expected: { reason: "probeFailed", message: expect.stringContaining("oversized") },
      },
    ])("reports $name as unavailable", ({ script, version, expected }) =>
      Effect.gen(function* () {
        if (yield* HostProcess.isWindows) return;
        const limits = yield* probeWith({ script, ...(version === undefined ? {} : { version }) });
        expect(limits.windows).toEqual([]);
        expect(limits.unavailable).toMatchObject(expected);
      }).pipe(Effect.scoped),
    );

    it.effect("asks for sign-in without running agy when the instance has no token", () =>
      Effect.gen(function* () {
        if (yield* HostProcess.isWindows) return;
        const limits = yield* probeWith({ script: "exit 9", signedIn: false });
        expect(limits.unavailable).toEqual({
          reason: "unsupported",
          message: "Sign in with Google to see Antigravity limits.",
        });
      }).pipe(Effect.scoped),
    );
  });
});
