import { useAtomValue } from "@effect/atom-react";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import {
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProjectMutateEntryInput,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { filesystemEnvironment } from "~/state/filesystem";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { flushFileSaveSessions, lockFileSaveSessions, unsavedFilePaths } from "./fileSaveSessions";
import { useWorkspaceFileTransfers } from "./workspaceFileTransfers";
import { FileEntryDialogs, type DialogState } from "./FileEntryDialogs";

type Mutation =
  | { operation: "delete"; relativePath: string; resolvedPath?: string }
  | {
      operation: "move";
      relativePath: string;
      destinationPath: string;
      resolvedPath?: string;
    };

type FileEntryActionProps = {
  environmentId: EnvironmentId;
  cwd: string;
  hostFolder: boolean;
  threadRef?: ScopedThreadRef | undefined;
  draft?: boolean | undefined;
  refresh: () => void;
  onEntryMutation?: ((mutation: Mutation) => void) | undefined;
};

async function resolveMutationSource(input: {
  environmentId: EnvironmentId;
  cwd: string;
  relativePath: string;
  missingMetadataMessage: string;
}): Promise<string | undefined> {
  const metadata = await executeAtomQuery(
    appAtomRegistry,
    filesystemEnvironment.getMetadata({
      environmentId: input.environmentId,
      input: {
        paths: [resolveWorkspaceFilePath(input.relativePath, input.cwd)],
        resolvePath: true,
      },
    }),
    { refresh: true, reportFailure: false, reportDefect: false },
  );
  if (metadata._tag === "Failure") throw squashAtomCommandFailure(metadata);
  const entry = metadata.value.entries[0];
  if (entry == null) return undefined;
  if (entry.symbolicLink === undefined || entry.resolvedPath === undefined)
    throw new Error(input.missingMetadataMessage);
  return entry.symbolicLink ? undefined : entry.resolvedPath;
}

function createFileEntryMutationActions(
  props: FileEntryActionProps,
  gt: ReturnType<typeof useGT>,
  setBusy: Dispatch<SetStateAction<boolean>>,
  setDialog: Dispatch<SetStateAction<DialogState>>,
) {
  const showError = (error: unknown) =>
    toastManager.add({
      type: "error",
      title: gt("File operation failed"),
      description: error instanceof Error ? error.message : String(error),
    });

  const mutate = async (input: ProjectMutateEntryInput) => {
    const affectsOpenFiles = input.operation === "delete" || input.operation === "move";
    const resolvedPath = affectsOpenFiles
      ? await resolveMutationSource({
          environmentId: props.environmentId,
          cwd: props.cwd,
          relativePath: input.relativePath,
          missingMetadataMessage: gt("Could not check the path."),
        })
      : undefined;
    const unlock = affectsOpenFiles
      ? lockFileSaveSessions(props.environmentId, props.cwd, [input.relativePath], resolvedPath)
      : () => {};
    try {
      if (affectsOpenFiles) {
        const failed = await flushFileSaveSessions(
          props.environmentId,
          props.cwd,
          [input.relativePath],
          resolvedPath,
        );
        const unsaved = [
          ...new Set([
            ...failed,
            ...unsavedFilePaths(props.environmentId, props.cwd, [input.relativePath], resolvedPath),
          ]),
        ];
        if (unsaved.length)
          throw new Error(gt("Could not save these files: {files}", { files: unsaved.join(", ") }));
      }
      const result = await runAtomCommand(
        appAtomRegistry,
        projectEnvironment.mutateEntry,
        {
          environmentId: props.environmentId,
          input,
        },
        { reportFailure: false, reportDefect: false },
      );
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      flushSync(() => {
        if (input.operation === "delete")
          props.onEntryMutation?.({
            operation: "delete",
            relativePath: input.relativePath,
            ...(resolvedPath !== undefined ? { resolvedPath } : {}),
          });
        if (input.operation === "move")
          props.onEntryMutation?.({
            operation: "move",
            relativePath: input.relativePath,
            destinationPath: input.destinationPath,
            ...(resolvedPath !== undefined ? { resolvedPath } : {}),
          });
      });
    } finally {
      unlock();
    }
  };

  const perform = async (input: ProjectMutateEntryInput) => {
    try {
      await mutate(input);
      return true;
    } catch (error) {
      showError(error);
      return false;
    } finally {
      props.refresh();
    }
  };

  const submitMutation = async (input: ProjectMutateEntryInput) => {
    setBusy(true);
    try {
      await mutate(input);
      setDialog(null);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
      props.refresh();
    }
  };

  return { mutate, perform, submitMutation, showError };
}

export function useFileEntryActions(props: FileEntryActionProps) {
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const write = useEnvironmentScope(props.environmentId, AuthFilesystemWriteScope);
  const operate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const enabled =
    !props.hostFolder && write && config?.environment.capabilities.workspaceEntryMutations === true;
  const canUpload = enabled && operate;
  const [dialog, setDialog] = useState<DialogState>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const uploadTarget = useRef("");

  const { mutate, perform, submitMutation, showError } = createFileEntryMutationActions(
    props,
    gt,
    setBusy,
    setDialog,
  );
  const openCreate = (kind: "createFile" | "createDirectory", path: string) => {
    setValue("");
    setDialog({ kind, path });
  };
  const openMove = (path: string) => {
    setValue(path.slice(0, Math.max(0, path.lastIndexOf("/"))));
    setDialog({ kind: "move", path });
  };
  const openDelete = (path: string, directory: boolean) =>
    setDialog({ kind: "delete", path, directory });
  const submit = async () => {
    if (!dialog || busy) return;
    const name = dialog.kind === "move" ? dialog.path.split("/").at(-1)! : value.trim();
    const directory = dialog.kind === "move" ? value.trim().replace(/\/+$/, "") : dialog.path;
    const destinationPath = directory ? `${directory}/${name}` : name;
    const input: ProjectMutateEntryInput =
      dialog.kind === "delete"
        ? {
            cwd: props.cwd,
            operation: "delete",
            relativePath: dialog.path,
            entryKind: dialog.directory ? "directory" : "file",
          }
        : dialog.kind === "move"
          ? { cwd: props.cwd, operation: "move", relativePath: dialog.path, destinationPath }
          : { cwd: props.cwd, operation: dialog.kind, relativePath: destinationPath };
    await submitMutation(input);
  };
  const chooseUpload = (directory: string) => {
    uploadTarget.current = directory;
    uploadInput.current?.click();
  };
  const { uploadFiles, download } = useWorkspaceFileTransfers(props, mutate);
  const controls = (
    <FileEntryDialogs
      dialog={dialog}
      setDialog={setDialog}
      value={value}
      setValue={setValue}
      busy={busy}
      submit={submit}
      uploadInput={uploadInput}
      uploadTarget={uploadTarget}
      uploadFiles={uploadFiles}
    />
  );
  return {
    enabled,
    canUpload,
    controls,
    openCreate,
    openMove,
    openDelete,
    chooseUpload,
    uploadFiles,
    download,
    perform,
    showError,
  };
}
