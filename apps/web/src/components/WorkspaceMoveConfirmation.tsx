import { useGT } from "gt-react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";

export function WorkspaceMoveConfirmation(props: {
  readonly destination: string | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const gt = useGT();
  return (
    <AlertDialog
      open={props.destination !== null}
      onOpenChange={(open) => {
        if (!open) props.onCancel();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{gt("Move this thread to another workspace?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {gt(
              "The next turn will run in {workspace}. Some providers start a new session and carry over the conversation context.",
              { workspace: props.destination ?? "" },
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>{gt("Cancel")}</AlertDialogClose>
          <Button onClick={props.onConfirm}>{gt("Move thread")}</Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
