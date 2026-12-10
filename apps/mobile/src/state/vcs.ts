import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { projectEnvironment } from "./projects";
import {
  createVcsActionManager,
  createVcsEnvironmentAtoms,
} from "@t3tools/client-runtime/state/vcs";

import { connectionAtomRuntime } from "../connection/runtime";

export const vcsEnvironment = createVcsEnvironmentAtoms(
  connectionAtomRuntime,
  projectEnvironment.invalidateWorkspace,
);
export const vcsActionManager = createVcsActionManager(connectionAtomRuntime);

const noVcsStatus = Atom.make(null);

export function useCheckoutRevision(environmentId: EnvironmentId | null, cwd: string | null) {
  // Keep the live VCS status stream active so checkoutGeneration advances on branch/index changes.
  useAtomValue(
    environmentId === null || cwd === null
      ? noVcsStatus
      : vcsEnvironment.status({ environmentId, input: { cwd, includeRemote: false } }),
  );
  return useAtomValue(
    vcsEnvironment.checkoutGeneration(
      environmentId === null || cwd === null ? null : { environmentId, cwd },
    ),
  );
}
