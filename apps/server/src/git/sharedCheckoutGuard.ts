import {
  GitCommandError,
  type OrchestrationV2ThreadShell,
  type ProjectId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as GitWorkflowService from "./GitWorkflowService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";

type CheckoutThread = Pick<
  OrchestrationV2ThreadShell,
  "id" | "title" | "projectId" | "worktreePath" | "activityRunStatus"
>;

/** Threads with an active run whose working directory is one of `checkoutPaths`. */
export function busyThreadsInCheckout<T extends CheckoutThread>(input: {
  readonly checkoutPaths: ReadonlyArray<string>;
  readonly projectIds: ReadonlySet<ProjectId>;
  readonly threads: ReadonlyArray<T>;
}): ReadonlyArray<T> {
  return input.threads.filter(
    (thread) =>
      (thread.activityRunStatus ?? null) !== null &&
      (thread.worktreePath === null
        ? input.projectIds.has(thread.projectId)
        : input.checkoutPaths.includes(thread.worktreePath)),
  );
}

function describeBusyCheckout(titles: ReadonlyArray<string>): string {
  const quoted = titles.map((title) => `'${title}'`);
  const names =
    quoted.length <= 2
      ? quoted.join(" and ")
      : `${quoted.slice(0, 2).join(", ")} and ${quoted.length - 2} more`;
  return `${names} ${quoted.length === 1 ? "is" : "are"} still working in this checkout. Wait for ${quoted.length === 1 ? "it" : "them"} to finish, or use a worktree for a separate branch.`;
}

export const checkoutBusyThreads = Effect.fn("sharedCheckoutGuard.checkoutBusyThreads")(function* <
  ProjectsError,
  SnapshotError,
>(input: {
  readonly cwd: string;
  readonly candidateCwds?: ReadonlyArray<string>;
  readonly projects: Effect.Effect<
    ReadonlyArray<{ readonly id: ProjectId; readonly workspaceRoot: string }>,
    ProjectsError
  >;
  readonly getShellSnapshot: (
    options: { readonly worktreePath: string } | { readonly projectId: ProjectId },
  ) => Effect.Effect<
    {
      readonly threads: ReadonlyArray<CheckoutThread>;
      readonly archivedThreads: ReadonlyArray<CheckoutThread>;
    },
    SnapshotError
  >;
}) {
  const gitWorkflow = yield* GitWorkflowService.GitWorkflowService;
  const path = yield* Path.Path;
  const maybeFs = yield* Effect.serviceOption(FileSystem.FileSystem);
  const realPath = (target: string) =>
    Option.isSome(maybeFs)
      ? maybeFs.value.realPath(target).pipe(Effect.orElseSucceed(() => target))
      : Effect.succeed(target);
  const root = yield* gitWorkflow.repositoryRoot(input.cwd);
  const realRoot = root === null ? null : yield* realPath(root);
  const canonicalRoots = [
    ...new Set([root, realRoot].filter((value): value is string => value !== null)),
  ];
  const rawCandidates = [input.cwd, ...(input.candidateCwds ?? []), ...canonicalRoots];
  const resolvedCandidates = yield* Effect.forEach(rawCandidates, realPath, {
    concurrency: "unbounded",
  });
  const checkoutPaths = [...new Set([...rawCandidates, ...resolvedCandidates])];
  const projects = yield* input.projects;
  const projectIds = new Set(
    (yield* Effect.forEach(
      projects,
      ({ id, workspaceRoot }) =>
        Effect.gen(function* () {
          const realWorkspaceRoot = yield* realPath(workspaceRoot);
          if (checkoutPaths.includes(workspaceRoot) || checkoutPaths.includes(realWorkspaceRoot)) {
            return [id];
          }
          const matchedRoot = canonicalRoots.find((candidateRoot) => {
            const prefix = candidateRoot.endsWith(path.sep)
              ? candidateRoot
              : candidateRoot + path.sep;
            return workspaceRoot.startsWith(prefix) || realWorkspaceRoot.startsWith(prefix);
          });
          if (matchedRoot === undefined) return [];
          const projectRoot = yield* gitWorkflow.repositoryRoot(workspaceRoot);
          if (projectRoot === null) return [];
          const realProjectRoot = yield* realPath(projectRoot);
          return canonicalRoots.includes(projectRoot) || canonicalRoots.includes(realProjectRoot)
            ? [id]
            : [];
        }),
      { concurrency: "unbounded" },
    )).flat(),
  );
  const snapshots = yield* Effect.forEach(
    [
      ...checkoutPaths.map((worktreePath) => input.getShellSnapshot({ worktreePath })),
      ...[...projectIds].map((projectId) => input.getShellSnapshot({ projectId })),
    ],
    Effect.result,
    { concurrency: "unbounded" },
  );
  const busy = busyThreadsInCheckout({
    checkoutPaths,
    projectIds,
    threads: snapshots.flatMap((snapshot) =>
      snapshot._tag === "Success"
        ? [...snapshot.success.threads, ...snapshot.success.archivedThreads]
        : [],
    ),
  });
  if (busy.length > 0) return busy;
  const failed = snapshots.find((snapshot) => snapshot._tag === "Failure");
  if (failed !== undefined) return yield* Effect.fail(failed.failure);
  return busy;
});

export const assertCheckoutIdle = Effect.fn("sharedCheckoutGuard.assertCheckoutIdle")(function* (
  operation: string,
  cwd: string,
) {
  const projectService = yield* ProjectService.ProjectService;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const busy = yield* checkoutBusyThreads({
    cwd,
    projects: projectService.snapshot.pipe(Effect.map((snapshot) => snapshot.projects)),
    getShellSnapshot: threadManagement.getShellSnapshot,
  }).pipe(
    Effect.mapError(
      (cause) =>
        new GitCommandError({
          operation,
          command: "git",
          cwd,
          detail: "Could not check whether the checkout is idle.",
          cause,
        }),
    ),
  );
  const titles = [...new Map(busy.map((thread) => [thread.id, thread.title])).values()];
  if (titles.length === 0) return;
  return yield* new GitCommandError({
    operation,
    command: "git",
    cwd,
    detail: describeBusyCheckout(titles),
  });
});
