import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import type {
  AssetResource,
  EnvironmentId,
  ProjectMutateEntryInput,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { toastManager } from "~/components/ui/toast";
import { downloadWithProgress, fetchWorkspaceDownload } from "~/lib/downloadWithProgress";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { assetEnvironment } from "~/state/assets";
import { attachmentEnvironment } from "~/state/attachments";
import { readPreparedConnection } from "~/state/session";
import { joinHostPath } from "./filePath";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

type WorkspaceFileTransferProps = {
  environmentId: EnvironmentId;
  cwd: string;
  threadRef?: ScopedThreadRef | undefined;
  draft?: boolean | undefined;
  refresh: () => void;
};

function createWorkspaceFileTransfers(
  props: WorkspaceFileTransferProps,
  mutate: (input: ProjectMutateEntryInput) => Promise<void>,
  gt: ReturnType<typeof useGT>,
) {
  const uploadFiles = async (directory: string, files: readonly File[]) => {
    const succeeded: string[] = [];
    const failures: string[] = [];
    const progressToast = toastManager.add({ type: "loading", title: gt("Uploading files") });
    for (const [index, file] of files.entries()) {
      toastManager.update(progressToast, {
        type: "loading",
        title: gt("Uploading file {current} of {total}", {
          current: index + 1,
          total: files.length,
        }),
        description: file.name,
      });
      const relativePath = directory ? `${directory}/${file.name}` : file.name;
      let attachmentId: string | null = null;
      try {
        if (file.size > MAX_UPLOAD_BYTES) throw new Error(gt("File exceeds 50 MB."));
        if (file.size === 0) {
          await mutate({ cwd: props.cwd, operation: "createFile", relativePath });
        } else {
          const mimeType = file.type || "application/octet-stream";
          const minted = await runAtomCommand(
            appAtomRegistry,
            attachmentEnvironment.createUploadUrl,
            {
              environmentId: props.environmentId,
              input: {
                type: "file",
                purpose: "workspace",
                name: file.name,
                mimeType,
                sizeBytes: file.size,
              },
            },
            { reportFailure: false, reportDefect: false },
          );
          if (minted._tag === "Failure") throw squashAtomCommandFailure(minted);
          attachmentId = minted.value.attachmentId;
          const connection = readPreparedConnection(props.environmentId);
          const url =
            connection && resolveAssetUrl(connection.httpBaseUrl, minted.value.relativeUrl);
          if (!url) throw new Error(gt("Reconnect to the environment and try again."));
          const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": mimeType },
            body: file,
          });
          if (!response.ok)
            throw new Error(gt("Upload rejected ({status})", { status: response.status }));
          await mutate({
            cwd: props.cwd,
            operation: "importUpload",
            relativePath,
            attachmentId: minted.value.attachmentId,
          });
          attachmentId = null;
        }
        succeeded.push(file.name);
      } catch (error) {
        failures.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
        if (attachmentId !== null) {
          const cleanup = await runAtomCommand(
            appAtomRegistry,
            attachmentEnvironment.remove,
            { environmentId: props.environmentId, input: { attachmentId } },
            { reportFailure: false, reportDefect: false },
          );
          if (cleanup._tag === "Failure") failures.push(String(squashAtomCommandFailure(cleanup)));
        }
      }
    }
    props.refresh();
    toastManager.update(progressToast, {
      type: failures.length ? "error" : "success",
      title: gt("Uploaded {count} of {total} files", {
        count: succeeded.length,
        total: files.length,
      }),
      description: [...succeeded, ...failures].join("\n"),
    });
  };
  const download = (path: string) =>
    downloadWithProgress(path.split("/").at(-1) || path, async (signal) => {
      if (!props.threadRef) throw new Error(gt("Reconnect to the environment and try again."));
      const connection = readPreparedConnection(props.environmentId);
      if (!connection) throw new Error(gt("Reconnect to the environment and try again."));
      const resource = workspaceDownloadResource({
        threadRef: props.threadRef,
        absolutePath: joinHostPath(props.cwd, path),
        draftCwd: props.draft ? props.cwd : null,
      });
      const result = await executeAtomQuery(
        appAtomRegistry,
        assetEnvironment.createUrl({ environmentId: props.environmentId, input: { resource } }),
        { refresh: true, reportFailure: false, reportDefect: false, signal },
      );
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      signal.throwIfAborted();
      return fetchWorkspaceDownload(
        resolveAssetUrl(connection.httpBaseUrl, result.value.relativeUrl),
        signal,
      );
    });
  return { uploadFiles, download };
}

export function useWorkspaceFileTransfers(
  props: WorkspaceFileTransferProps,
  mutate: (input: ProjectMutateEntryInput) => Promise<void>,
) {
  const gt = useGT();
  return createWorkspaceFileTransfers(props, mutate, gt);
}

// A draft has no thread yet, so scope the download to its workspace.
export function workspaceDownloadResource({
  threadRef,
  absolutePath,
  draftCwd,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly absolutePath: string;
  readonly draftCwd: string | null;
}): AssetResource {
  return draftCwd === null
    ? {
        _tag: "media-file",
        threadId: threadRef.threadId,
        path: absolutePath,
        disposition: "attachment",
      }
    : {
        _tag: "draft-workspace-file",
        cwd: draftCwd,
        path: absolutePath,
        disposition: "attachment",
      };
}
