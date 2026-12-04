// @effect-diagnostics nodeBuiltinImport:off -- Exclusive file operations are not exposed by Effect FileSystem.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { ProjectMutateEntryInput } from "@t3tools/contracts";
import {
  isWorkspaceUploadId,
  resolveWorkspaceUploadPath,
  workspaceUploadMarkerDirectory,
  workspaceUploadMarkerPath,
} from "../attachmentStore.ts";
import { isServerInternalResolvedPath } from "../auth/serverInternalPaths.ts";

type Options = {
  readonly attachmentsDir: string;
  readonly isInGitFolder: (path: string) => Promise<boolean>;
  readonly platform: NodeJS.Platform;
  readonly stateDir: string;
  readonly secretsDir: string;
};

// @effect-diagnostics-next-line extendsNativeError:off -- The service maps this validation failure to a typed Effect error.
export class WorkspaceEntryValidationError extends Error {}

function isWithin(root: string, candidate: string) {
  const relative = NodePath.relative(root, candidate);
  return (
    relative !== ".." && !relative.startsWith(`..${NodePath.sep}`) && !NodePath.isAbsolute(relative)
  );
}

async function resolveTarget(root: string, relativePath: string, options: Options) {
  if (
    NodePath.isAbsolute(relativePath) ||
    relativePath
      .split(options.platform === "win32" ? /[\\/]/ : "/")
      .some((part) => part === "." || part === ".." || part === "")
  ) {
    throw new WorkspaceEntryValidationError("Invalid workspace path.");
  }
  const named = NodePath.resolve(root, relativePath);
  if (named === root || !isWithin(root, named))
    throw new WorkspaceEntryValidationError("Path is outside the workspace.");
  // ponytail: Parent validation can race a same-user filesystem change; use descriptor-relative operations if the runtime exposes them.
  const parent = await NodeFSP.realpath(NodePath.dirname(named));
  const target = NodePath.join(parent, NodePath.basename(named));
  if (
    !isWithin(root, parent) ||
    (await options.isInGitFolder(named)) ||
    (await options.isInGitFolder(target))
  ) {
    throw new WorkspaceEntryValidationError(
      "Path is outside the workspace or inside Git metadata.",
    );
  }
  return target;
}

async function serverPaths(options: Options) {
  const canonical = (value: string) =>
    NodeFSP.realpath(value).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === "ENOENT") return NodePath.resolve(value);
      throw cause;
    });
  const [stateDir, secretsDir, markerDir] = await Promise.all([
    canonical(options.stateDir),
    canonical(options.secretsDir),
    canonical(workspaceUploadMarkerDirectory(options.attachmentsDir)),
  ]);
  return { stateDir, secretsDir, markerDir };
}

async function directoryIdentity(directory: string): Promise<string | null> {
  try {
    const stat = await NodeFSP.lstat(directory, { bigint: true });
    return stat.isDirectory() ? `${stat.dev}:${stat.ino}` : null;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw cause;
  }
}

async function isWithinDirectory(root: string, directory: string): Promise<boolean> {
  if (isWithin(root, directory)) return true;
  // Realpath can preserve the requested spelling on a case-insensitive volume.
  const rootIdentity = await directoryIdentity(root);
  if (rootIdentity === null) return false;
  for (let parent = directory; ; parent = NodePath.dirname(parent)) {
    if ((await directoryIdentity(parent)) === rootIdentity) return true;
    if (NodePath.dirname(parent) === parent) return false;
  }
}

async function touchesInternalDirectory(
  resolved: string,
  paths: Awaited<ReturnType<typeof serverPaths>>,
  isDirectory: boolean,
): Promise<boolean> {
  if (isDirectory && isWithin(resolved, "/dev/fd")) return true;
  const parent = NodePath.dirname(resolved);
  const protectedDirs = [paths.secretsDir, paths.markerDir];
  const checks = protectedDirs.map((directory) => isWithinDirectory(directory, parent));
  if (isDirectory) {
    for (const directory of [...protectedDirs, paths.stateDir]) {
      checks.push(isWithinDirectory(resolved, directory));
    }
  } else if (NodePath.basename(resolved).toLowerCase().includes(".sqlite")) {
    checks.push(
      Promise.all([directoryIdentity(paths.stateDir), directoryIdentity(parent)]).then(
        ([state, candidate]) => state !== null && state === candidate,
      ),
    );
  }
  return (await Promise.all(checks)).some(Boolean);
}

async function assertAllowed(target: string, options: Options, source: boolean) {
  const stat = await NodeFSP.lstat(target).catch((cause: NodeJS.ErrnoException) => {
    if (!source && cause.code === "ENOENT") return null;
    throw cause;
  });
  const paths = await serverPaths(options);
  const resolved = stat && !stat.isSymbolicLink() ? await NodeFSP.realpath(target) : target;
  if (
    isServerInternalResolvedPath(NodePath, target, paths) ||
    isServerInternalResolvedPath(NodePath, resolved, paths) ||
    (await touchesInternalDirectory(resolved, paths, stat?.isDirectory() === true))
  ) {
    throw new WorkspaceEntryValidationError("The path contains protected server data.");
  }
  if (source && stat?.isSymbolicLink()) return stat;
  if (
    source &&
    stat?.isDirectory() &&
    (await options.isInGitFolder(NodePath.join(resolved, "__entry__")))
  ) {
    throw new WorkspaceEntryValidationError("Cannot mutate a Git repository's metadata directory.");
  }
  return stat;
}

async function moveDirectory(source: string, target: string, platform: NodeJS.Platform) {
  if (platform === "win32") {
    await NodeFSP.rename(source, target);
    return;
  }
  await NodeFSP.mkdir(target);
  const reservation = await NodeFSP.lstat(target);
  try {
    await NodeFSP.rename(source, target);
  } catch (cause) {
    const current = await NodeFSP.lstat(target);
    if (current.dev === reservation.dev && current.ino === reservation.ino)
      await NodeFSP.rmdir(target);
    throw cause;
  }
}

async function moveEntry(source: string, target: string, platform: NodeJS.Platform) {
  const sourceStat = await NodeFSP.lstat(source);
  if (source === target) return;
  if (
    NodePath.dirname(source) === NodePath.dirname(target) &&
    source.toLowerCase() === target.toLowerCase()
  ) {
    const targetStat = await NodeFSP.lstat(target).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === "ENOENT") return null;
      throw cause;
    });
    if (targetStat && targetStat.dev === sourceStat.dev && targetStat.ino === sourceStat.ino) {
      await NodeFSP.rename(source, target);
      return;
    }
  }
  if (sourceStat.isDirectory()) {
    if (isWithin(source, target))
      throw new WorkspaceEntryValidationError("Cannot move a directory into itself.");
    await moveDirectory(source, target, platform);
    return;
  }
  await NodeFSP.link(source, target);
  try {
    await NodeFSP.unlink(source);
  } catch (cause) {
    await NodeFSP.unlink(target);
    throw cause;
  }
}

async function importUpload(attachmentId: string, target: string, attachmentsDir: string) {
  if (!isWorkspaceUploadId(attachmentId)) {
    throw new WorkspaceEntryValidationError("Upload is not a pending workspace upload.");
  }
  const pending = resolveWorkspaceUploadPath({ attachmentsDir, attachmentId });
  if (!pending) throw new WorkspaceEntryValidationError("Upload not found or already consumed.");
  const marker = workspaceUploadMarkerPath(attachmentsDir, attachmentId);
  await NodeFSP.mkdir(NodePath.dirname(marker), { recursive: true });
  const markerHandle = await NodeFSP.open(marker, "wx").catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "EEXIST")
      throw new WorkspaceEntryValidationError("Upload already consumed.");
    throw cause;
  });
  await markerHandle.close();
  try {
    await NodeFSP.rm(`${pending}.txt`, { force: true });
    await NodeFSP.copyFile(pending, target, NodeFS.constants.COPYFILE_EXCL);
  } catch (cause) {
    await NodeFSP.unlink(marker);
    throw cause;
  }
  try {
    await NodeFSP.unlink(pending);
  } catch (cause) {
    await NodeFSP.unlink(target);
    await NodeFSP.unlink(marker);
    throw cause;
  }
}

export async function mutateWorkspaceEntry(input: ProjectMutateEntryInput, options: Options) {
  const root = await NodeFSP.realpath(NodePath.resolve(input.cwd));
  const target = await resolveTarget(root, input.relativePath, options);
  const source = input.operation === "delete" || input.operation === "move";
  const stat = await assertAllowed(target, options, source);
  switch (input.operation) {
    case "createFile":
      await NodeFSP.writeFile(target, "", { flag: "wx" });
      break;
    case "createDirectory":
      await NodeFSP.mkdir(target);
      break;
    case "delete":
      if (!stat) throw new WorkspaceEntryValidationError("The entry no longer exists.");
      if (!stat.isSymbolicLink() && stat.isDirectory() !== (input.entryKind === "directory")) {
        throw new WorkspaceEntryValidationError(
          "The entry type changed. Refresh and confirm deletion again.",
        );
      }
      if (stat.isDirectory()) await NodeFSP.rm(target, { recursive: true });
      else await NodeFSP.unlink(target);
      break;
    case "move": {
      const destination = await resolveTarget(root, input.destinationPath, options);
      await assertAllowed(destination, options, false);
      await moveEntry(target, destination, options.platform);
      return { relativePath: input.destinationPath };
    }
    case "importUpload":
      await importUpload(input.attachmentId, target, options.attachmentsDir);
      break;
  }
  return { relativePath: input.relativePath };
}
