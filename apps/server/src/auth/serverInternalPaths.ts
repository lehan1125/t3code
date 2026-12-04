// @effect-diagnostics nodeBuiltinImport:off - Effect's realPath keeps the requested letter case.
import * as NodeFSP from "node:fs/promises";

import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { workspaceUploadMarkerDirectory } from "../attachmentStore.ts";

export function isServerInternalResolvedPath(
  path: Pick<Path.Path, "relative" | "sep" | "isAbsolute" | "dirname" | "basename">,
  file: string,
  paths: { readonly stateDir: string; readonly secretsDir: string; readonly markerDir: string },
): boolean {
  const within = (root: string) => {
    const relative = path.relative(root, file);
    return (
      relative === "" ||
      (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    );
  };
  // macOS does not resolve `/dev/fd/N` to the open file's path.
  return (
    within(paths.secretsDir) ||
    within(paths.markerDir) ||
    (path.relative(paths.stateDir, path.dirname(file)) === "" &&
      path.basename(file).toLowerCase().includes(".sqlite")) ||
    within("/dev/fd")
  );
}

/** Builds a check for the server's own state files, which client file reads do not serve. */
export const makeIsServerInternalPath = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  // Native realpath returns the on-disk letter case.
  const realPath = (value: string) =>
    Effect.promise(() => NodeFSP.realpath(value).catch(() => path.resolve(value)));
  return Effect.fn("ServerInternalPaths.isServerInternalPath")(function* (filePath: string) {
    const [file, stateDir, secretsDir, markerDir] = yield* Effect.all(
      [
        realPath(filePath),
        realPath(config.stateDir),
        realPath(config.secretsDir),
        realPath(workspaceUploadMarkerDirectory(config.attachmentsDir)),
      ],
      { concurrency: "unbounded" },
    );
    return isServerInternalResolvedPath(path, file, { stateDir, secretsDir, markerDir });
  });
});
