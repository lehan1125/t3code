import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { useRightPanelStore } from "~/rightPanelStore";
import { readProjects, readThreadShells } from "~/state/entities";

import type { FileEntryTabMutation } from "./fileEntryTabs";
import { getProjectFileResolvedPath } from "./projectFilesQueryState";

export function applyWorkspaceFileEntryMutation(input: {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string;
  readonly mutation: FileEntryTabMutation;
}): void {
  const { threadRef, cwd, mutation } = input;
  const { environmentId } = threadRef;
  const projectRoots = new Map(
    readProjects()
      .filter((project) => project.environmentId === environmentId)
      .map((project) => [project.id, project.workspaceRoot]),
  );
  const threadCwds = new Map([[scopedThreadKey(threadRef), cwd]]);
  for (const thread of readThreadShells()) {
    if (thread.environmentId !== environmentId) continue;
    const root = thread.worktreePath ?? projectRoots.get(thread.projectId);
    if (root) threadCwds.set(scopedThreadKey({ environmentId, threadId: thread.id }), root);
  }
  useRightPanelStore.getState().applyFileEntryMutation({
    threadCwds,
    cwd,
    mutation,
    resolveTabPath: (tabCwd, path) => getProjectFileResolvedPath(environmentId, tabCwd, path),
  });
}
