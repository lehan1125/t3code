import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PencilIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import { subscribePreviewAction, type PreviewAction } from "~/components/preview/previewActionBus";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { FilePathInput } from "./FilePathInput";

interface FilePathBarProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly absolutePath: string;
  readonly shortcutEnabled: boolean;
  readonly onOpenFile: (path: string) => void;
  readonly onNavigateFolder: (path: string) => void;
  readonly children: ReactNode;
}

export function FilePathBar(props: FilePathBarProps) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const onAction = useEffectEvent((action: PreviewAction) => {
    if (action !== "focus-file-path" || !bar.current) return;
    const panel = document.activeElement?.closest("[data-preview-panel-mode]");
    if (bar.current.closest("[data-preview-panel-mode]") !== panel) return;
    if (editing) bar.current.querySelector("input")?.select();
    else setEditing(true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listen for the right panel's shortcut only while visible
  useEffect(() => {
    if (!props.shortcutEnabled) return;
    return subscribePreviewAction(onAction);
  }, [props.shortcutEnabled]);

  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-1"
      data-file-path-bar
      ref={bar}
      onPointerDown={(event) => {
        if (
          event.button === 0 &&
          (event.target as HTMLElement).hasAttribute("data-file-path-blank")
        ) {
          setEditing(true);
        }
      }}
    >
      {editing ? (
        <FilePathInput
          key={props.absolutePath}
          environmentId={props.environmentId}
          cwd={props.cwd}
          absolutePath={props.absolutePath}
          onOpenFile={props.onOpenFile}
          onNavigateFolder={props.onNavigateFolder}
          onClose={(focus) => {
            restoreFocus.current = focus;
            setEditing(false);
          }}
        />
      ) : (
        <>
          {props.children}
          <SharedTooltipTrigger
            label={gt("Enter path")}
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={gt("Enter path")}
                ref={(button) => {
                  if (button && restoreFocus.current) {
                    restoreFocus.current = false;
                    button.focus();
                  }
                }}
                onClick={() => setEditing(true)}
              />
            }
          >
            <PencilIcon />
          </SharedTooltipTrigger>
        </>
      )}
    </div>
  );
}

export function OutsideWorkspaceNotice({ onReturn }: { readonly onReturn: () => void }) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-1">
      <span className="min-w-0 text-xs text-muted-foreground">
        <T>Outside workspace · Read-only</T>
      </span>
      <Button variant="ghost" size="xs" onClick={onReturn}>
        <T>Back to workspace</T>
      </Button>
    </div>
  );
}
