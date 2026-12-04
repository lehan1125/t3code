import {
  isHostPath,
  resolveWorkspaceFilePath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";

import type { RightPanelSurface, ThreadRightPanelState } from "~/rightPanelStore";

export type FileEntryTabMutation = { readonly resolvedPath?: string } & (
  | { readonly operation: "delete"; readonly relativePath: string }
  | { readonly operation: "move"; readonly relativePath: string; readonly destinationPath: string }
);

type TabMutationContext = {
  readonly cwd: string;
  readonly tabCwd: string;
  readonly mutation: FileEntryTabMutation;
  readonly resolveTabPath?: (cwd: string, path: string) => string | undefined;
};

function resolvedSuffix(path: string, context: TabMutationContext): string | null {
  if (context.mutation.resolvedPath === undefined) return null;
  const resolved = context.resolveTabPath?.(context.tabCwd, path);
  return resolved === undefined
    ? null
    : workspaceRelativeFilePath(resolved, context.mutation.resolvedPath);
}

function updatedPath(path: string, context: TabMutationContext): string | null {
  const { cwd, tabCwd, mutation } = context;
  const suffix =
    workspaceRelativeFilePath(
      resolveWorkspaceFilePath(path, tabCwd),
      resolveWorkspaceFilePath(mutation.relativePath, cwd),
    ) ?? resolvedSuffix(path, context);
  if (suffix === null) return path;
  if (mutation.operation === "delete") return null;
  const moved = resolveWorkspaceFilePath(
    suffix === "." ? mutation.destinationPath : `${mutation.destinationPath}/${suffix}`,
    cwd,
  );
  return isHostPath(path) ? moved : (workspaceRelativeFilePath(moved, tabCwd) ?? moved);
}

function updatedSurface(surface: RightPanelSurface, context: TabMutationContext) {
  if (surface.kind !== "files" && (surface.kind !== "file" || surface.attachment)) return surface;
  const trail =
    surface.folderTrail === undefined ? undefined : updatedPath(surface.folderTrail, context);
  const { folderTrail: _oldTrail, ...rest } = surface;
  if (rest.kind === "files")
    return trail === surface.folderTrail
      ? surface
      : { ...rest, ...(trail ? { folderTrail: trail } : {}) };
  const relativePath = updatedPath(rest.relativePath, context);
  if (relativePath === null) return null;
  if (relativePath === rest.relativePath && trail === surface.folderTrail) return surface;
  return {
    ...rest,
    id: `file:${relativePath}` as const,
    relativePath,
    ...(trail ? { folderTrail: trail } : {}),
  };
}

export function reconcileFileEntryTabs(
  current: ThreadRightPanelState,
  context: TabMutationContext,
): ThreadRightPanelState {
  const updated = current.surfaces.map((surface) => updatedSurface(surface, context));
  if (updated.every((surface, index) => surface === current.surfaces[index])) return current;
  const activeIndex = current.surfaces.findIndex(
    (surface) => surface.id === current.activeSurfaceId,
  );
  const surfaces = Array.from(
    new Map(
      updated.flatMap((surface) => (surface ? [[surface.id, surface] as const] : [])),
    ).values(),
  );
  if (surfaces.length === 0) surfaces.push({ kind: "files", id: "files" });
  const activeSurfaceId =
    activeIndex < 0
      ? null
      : ((updated[activeIndex] ?? surfaces[Math.min(activeIndex, surfaces.length - 1)])?.id ??
        null);
  return { ...current, surfaces, activeSurfaceId };
}
