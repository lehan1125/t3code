import { useGT } from "gt-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";

export type DialogState =
  | { kind: "createFile" | "createDirectory" | "move"; path: string }
  | { kind: "delete"; path: string; directory: boolean }
  | null;

export function FileEntryDialogs({
  dialog,
  setDialog,
  value,
  setValue,
  busy,
  submit,
  uploadInput,
  uploadTarget,
  uploadFiles,
}: {
  dialog: DialogState;
  setDialog: Dispatch<SetStateAction<DialogState>>;
  value: string;
  setValue: Dispatch<SetStateAction<string>>;
  busy: boolean;
  submit: () => Promise<void>;
  uploadInput: RefObject<HTMLInputElement | null>;
  uploadTarget: RefObject<string>;
  uploadFiles: (directory: string, files: readonly File[]) => Promise<void>;
}) {
  const gt = useGT();
  return (
    <>
      <input
        ref={uploadInput}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length) void uploadFiles(uploadTarget.current, files);
        }}
      />
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setDialog(null);
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              {dialog?.kind === "delete"
                ? gt("Delete {name}?", { name: dialog.path.split("/").at(-1) })
                : dialog?.kind === "move"
                  ? gt("Move to folder")
                  : dialog?.kind === "createDirectory"
                    ? gt("New folder")
                    : gt("New file")}
            </DialogTitle>
            {dialog?.kind === "delete" ? (
              <DialogDescription>
                {dialog.directory
                  ? gt(
                      "This folder and all its contents will be permanently deleted from the server.",
                    )
                  : gt("This file will be permanently deleted from the server.")}{" "}
                {gt("This action cannot be undone.")}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {dialog && dialog.kind !== "delete" ? (
            <div className="px-6 pb-4">
              <Input
                autoFocus
                aria-label={dialog.kind === "move" ? gt("Destination folder") : gt("Name")}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void submit();
                  }
                }}
              />
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>
              {gt("Cancel")}
            </Button>
            <Button
              variant={dialog?.kind === "delete" ? "destructive" : "default"}
              onClick={() => void submit()}
              disabled={
                busy || (dialog?.kind !== "delete" && dialog?.kind !== "move" && !value.trim())
              }
            >
              {dialog?.kind === "delete"
                ? gt("Delete")
                : dialog?.kind === "move"
                  ? gt("Move")
                  : gt("Create")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
