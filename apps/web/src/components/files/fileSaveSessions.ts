import { AuthFilesystemWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { type AtomCommandResult, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useEffect, type RefObject } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "~/state/session";

import { FileSaveCoordinator } from "./fileSaveCoordinator";
import { filePathAffectedByMutation } from "./filePath";
import {
  confirmProjectFileQueryData,
  getProjectFileResolvedPath,
  getUnsavedProjectFileQueryData,
  unsavedProjectFilePaths,
} from "./projectFilesQueryState";

export interface FileSaveTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly resolvedPath?: string | undefined;
}

export type FilePendingListener = (relativePath: string, pending: boolean) => void;

export interface FileSaveSessionDeps {
  readonly debounceMs: number;
  readonly canPersist: (target: FileSaveTarget) => boolean;
  /** Calls `onWritable` each time the target environment regains write access. */
  readonly subscribeWritable: (target: FileSaveTarget, onWritable: () => void) => () => void;
  readonly persist: (
    target: FileSaveTarget,
    contents: string,
  ) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly confirm: (target: FileSaveTarget, contents: string) => boolean;
  readonly readUnsaved: (target: FileSaveTarget) => string | null;
  readonly readResolvedPath?: (target: FileSaveTarget) => string | undefined;
}

interface FileSaveSession {
  readonly target: FileSaveTarget;
  readonly coordinator: FileSaveCoordinator;
  readonly waiters: Array<(saved: boolean) => void>;
  /** Lease count per listener; surfaces may share one listener. */
  readonly listeners: Map<FilePendingListener, number>;
  readonly unsubscribeWritable: () => void;
  leases: number;
  /** The last release flushed, and the session stays open until that settles. */
  flushingOnRelease: boolean;
}

/**
 * One save session, so one ordered write queue, per file. A released session
 * stays open until its flush settles, so a surface rejoining meanwhile reuses
 * it instead of racing the flush. A session that cannot write closes at once,
 * and the next one, or regained write access, resumes the unsaved draft.
 */
export function createFileSaveSessions(deps: FileSaveSessionDeps) {
  const sessions = new Map<string, FileSaveSession>();

  const recover = (target: FileSaveTarget, coordinator: FileSaveCoordinator) => {
    if (!deps.canPersist(target)) return;
    const unsaved = deps.readUnsaved(target);
    if (unsaved !== null) coordinator.change(unsaved);
  };

  const create = (key: string, target: FileSaveTarget): FileSaveSession => {
    const listeners = new Map<FilePendingListener, number>();
    const waiters: Array<(saved: boolean) => void> = [];
    const coordinator: FileSaveCoordinator = new FileSaveCoordinator({
      debounceMs: deps.debounceMs,
      canPersist: () => deps.canPersist(target),
      // The last surface's listeners outlive it: a flush that settles after
      // the session is released still has to clear the pending marker.
      onPendingChange: (pending) => {
        for (const listener of listeners.keys()) listener(target.relativePath, pending);
      },
      persist: (contents) => deps.persist(target, contents),
      onConfirmed: (contents) => deps.confirm(target, contents),
      onSettled: () => {
        const saved = coordinator.unconfirmedContents === null && deps.readUnsaved(target) === null;
        for (const resolve of waiters.splice(0)) resolve(saved);
        if (!session.flushingOnRelease) return;
        session.flushingOnRelease = false;
        if (session.leases === 0) {
          if (sessions.get(key) === session) sessions.delete(key);
          session.unsubscribeWritable();
        } else if (coordinator.unconfirmedContents !== null) {
          // A surface rejoined while the release flush failed; retry it once.
          recover(target, coordinator);
        }
      },
    });
    const unsubscribeWritable = deps.subscribeWritable(target, () => recover(target, coordinator));
    const session: FileSaveSession = {
      target,
      coordinator,
      waiters,
      listeners,
      unsubscribeWritable,
      leases: 0,
      flushingOnRelease: false,
    };
    return session;
  };

  const acquire = (target: FileSaveTarget, onPendingChange: FilePendingListener): (() => void) => {
    const key = fileSaveKey(target);
    const existing = sessions.get(key);
    const session = existing ?? create(key, target);
    sessions.set(key, session);
    session.leases += 1;
    session.listeners.set(onPendingChange, (session.listeners.get(onPendingChange) ?? 0) + 1);
    if (!existing) recover(target, session.coordinator);
    else if (session.coordinator.unconfirmedContents !== null) {
      onPendingChange(target.relativePath, true);
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      session.leases -= 1;
      if (session.leases > 0) {
        const count = (session.listeners.get(onPendingChange) ?? 1) - 1;
        if (count > 0) session.listeners.set(onPendingChange, count);
        else session.listeners.delete(onPendingChange);
        return;
      }
      session.flushingOnRelease = true;
      session.coordinator.flush();
    };
  };

  return {
    /** Holds the file's session open until the returned release runs. */
    acquire,
    /** Edits for a file nobody holds open are dropped, so retired editors stay inert. */
    change(target: FileSaveTarget, contents: string): void {
      const session = sessions.get(fileSaveKey(target));
      if (session && session.leases > 0) session.coordinator.change(contents);
    },
    async flushPaths(
      environmentId: EnvironmentId,
      cwd: string,
      paths: readonly string[],
      resolvedPath?: string,
    ) {
      const affected = [...sessions.values()].filter(
        ({ target }) =>
          target.environmentId === environmentId &&
          filePathAffectedByMutation(
            { ...target, resolvedPath: deps.readResolvedPath?.(target) ?? target.resolvedPath },
            { cwd, paths, resolvedPath },
          ),
      );
      const results = await Promise.all(
        affected.map((session) => {
          if (session.coordinator.unconfirmedContents === null)
            recover(session.target, session.coordinator);
          return new Promise<boolean>((resolve) => {
            session.waiters.push(resolve);
            session.coordinator.flush();
          });
        }),
      );
      return affected
        .filter((_, index) => !results[index])
        .map(({ target }) => target.relativePath);
    },
  };
}

function fileSaveKey({ environmentId, cwd, relativePath }: FileSaveTarget): string {
  return `${environmentId}\u0000${cwd}\u0000${relativePath}`;
}

const fileSaveSessions = createFileSaveSessions({
  debounceMs: 500,
  canPersist: ({ environmentId }) => readEnvironmentScope(environmentId, AuthFilesystemWriteScope),
  subscribeWritable: ({ environmentId }, onWritable) => {
    let writable = readEnvironmentScope(environmentId, AuthFilesystemWriteScope);
    return appAtomRegistry.subscribe(
      environmentSession.sessionStateAtom(environmentId),
      (state) => {
        const next = sessionHasScope(state, AuthFilesystemWriteScope);
        if (next && !writable) onWritable();
        writable = next;
      },
    );
  },
  persist: ({ environmentId, cwd, relativePath }, contents) =>
    runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
      environmentId,
      input: { cwd, relativePath, contents },
    }),
  confirm: ({ environmentId, cwd, relativePath }, contents) =>
    confirmProjectFileQueryData(environmentId, cwd, relativePath, contents),
  readUnsaved: ({ environmentId, cwd, relativePath }) =>
    getUnsavedProjectFileQueryData(environmentId, cwd, relativePath)?.contents ?? null,
  readResolvedPath: ({ environmentId, cwd, relativePath }) =>
    getProjectFileResolvedPath(environmentId, cwd, relativePath),
});

export const flushFileSaveSessions = fileSaveSessions.flushPaths;

interface FileMutationLock {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly paths: readonly string[];
  readonly resolvedPath?: string | undefined;
}
const mutationLocks = new Set<FileMutationLock>();
const guardedEditors = new Map<HTMLElement, FileSaveTarget>();

function registerGuardedEditor(element: HTMLElement, target: FileSaveTarget): () => void {
  guardedEditors.set(element, target);
  element.inert = targetLocked(target);
  return () => {
    guardedEditors.delete(element);
  };
}

function targetLocked(target: FileSaveTarget): boolean {
  return [...mutationLocks].some(
    (lock) =>
      lock.environmentId === target.environmentId &&
      filePathAffectedByMutation(
        {
          ...target,
          resolvedPath:
            getProjectFileResolvedPath(target.environmentId, target.cwd, target.relativePath) ??
            target.resolvedPath,
        },
        lock,
      ),
  );
}

export function lockFileSaveSessions(
  environmentId: EnvironmentId,
  cwd: string,
  paths: readonly string[],
  resolvedPath?: string,
): () => void {
  const lock = { environmentId, cwd, paths, resolvedPath };
  mutationLocks.add(lock);
  for (const [element, target] of guardedEditors) element.inert = targetLocked(target);
  return () => {
    mutationLocks.delete(lock);
    for (const [element, target] of guardedEditors) element.inert = targetLocked(target);
  };
}

export function unsavedFilePaths(
  environmentId: EnvironmentId,
  cwd: string,
  paths: readonly string[],
  resolvedPath?: string,
): string[] {
  return unsavedProjectFilePaths(environmentId, cwd, paths, resolvedPath);
}

/** Holds the file's save session while the surface is mounted; the last surface to leave flushes. */
export function useFileSaveSession(
  { environmentId, cwd, relativePath, resolvedPath }: FileSaveTarget,
  onPendingChange: FilePendingListener,
  guardRef?: RefObject<HTMLElement | null>,
): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the lease is a mount-scoped external resource; React runs every unmount cleanup before mount setups, so a surface switch flushes before the next surface recovers.
  useEffect(() => {
    const target = { environmentId, cwd, relativePath, resolvedPath };
    const release = fileSaveSessions.acquire(target, onPendingChange);
    const element = guardRef?.current;
    const releaseGuard = element ? registerGuardedEditor(element, target) : undefined;
    return () => {
      releaseGuard?.();
      release();
    };
  }, [environmentId, cwd, relativePath, resolvedPath, onPendingChange, guardRef]);
}

export function changeFileSaveSession(target: FileSaveTarget, contents: string): void {
  fileSaveSessions.change(target, contents);
}
