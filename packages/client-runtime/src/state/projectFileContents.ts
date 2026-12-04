import type { EnvironmentId } from "@t3tools/contracts";
import { resolveWorkspaceFilePath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import type { OptimisticProjectFile, OptimisticProjectFileTarget } from "./projectCommands.ts";

export function invalidateProjectFileContents(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly paths: ReadonlySet<string>;
  readonly targets: WeakMap<Atom.Atom<unknown>, OptimisticProjectFileTarget>;
  readonly optimisticFile: (
    target: OptimisticProjectFileTarget,
  ) => Atom.Writable<OptimisticProjectFile | null>;
}) {
  const { registry, environmentId, paths, targets, optimisticFile } = input;
  const changedPaths = [...paths];
  Atom.batch(() => {
    for (const node of registry.getNodes().values()) {
      const target = targets.get(node.atom);
      if (!target || target.environmentId !== environmentId) continue;
      const path = resolveWorkspaceFilePath(target.relativePath, target.cwd);
      if (!changedPaths.some((changed) => workspaceRelativeFilePath(path, changed) !== null))
        continue;
      const overlay = optimisticFile(target);
      if (registry.get(overlay)?.saved) registry.set(overlay, null);
      // Entry changes can replace a file's identity. Discard its bytes before refetching.
      node.setInitialValue(AsyncResult.initial(true));
      registry.refresh(node.atom);
    }
  });
}
