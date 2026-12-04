import type { EnvironmentId } from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { FileIcon, FolderIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "~/components/ui/autocomplete";
import { filesystemEnvironment } from "~/state/filesystem";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import {
  addressTraversesParent,
  fileAddressDirectory,
  fileAddressNeedsHome,
  fileAddressPanelPath,
  fileAddressSuggestions,
  parseFileAddress,
} from "./filePathBar.logic";

type AddressSuggestion = ReturnType<typeof fileAddressSuggestions>["items"][number];

function useAddressSuggestions(environmentId: EnvironmentId, address: string | null) {
  const messages = useMessages();
  const target =
    address === null || addressTraversesParent(address) ? null : fileAddressDirectory(address);
  const directory = target?.directory;
  const parent = useEnvironmentQuery(
    directory === undefined
      ? null
      : filesystemEnvironment.getMetadata({ environmentId, input: { paths: [directory] } }),
    messages,
  );
  const listing = useEnvironmentQuery(
    directory !== undefined && parent.data?.entries[0]?.kind === "directory"
      ? projectEnvironment.listEntries({
          environmentId,
          input: { cwd: directory, directoryPath: "" },
        })
      : null,
    messages,
  );
  return {
    ...(target && listing.data
      ? fileAddressSuggestions(listing.data, target)
      : { items: [], hasMore: false }),
    error: parent.error ?? listing.error,
    pending: parent.isPending || listing.isPending,
  };
}

interface FilePathInputProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly absolutePath: string;
  readonly onOpenFile: (path: string) => void;
  readonly onNavigateFolder: (path: string) => void;
  readonly onClose: (restoreFocus: boolean) => void;
}

function useFilePathNavigation(props: FilePathInputProps) {
  const { cwd, environmentId } = props;
  const gt = useGT();
  const messages = useMessages();
  const request = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const getMetadata = useAtomQueryRunner(filesystemEnvironment.getMetadata, {
    refresh: true,
    reportFailure: false,
  });
  const getHome = useAtomQueryRunner(filesystemEnvironment.browse, { reportFailure: false });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abort path reads when the address input unmounts
  useEffect(() => () => request.current?.abort(), []);

  const openPath = async (value: string, path: string | null) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError(null);
    const signal = controller.signal;
    if (path === null && fileAddressNeedsHome(value)) {
      const home = await getHome({ environmentId, input: { partialPath: "~/" } }, { signal });
      if (signal.aborted) return;
      if (home._tag !== "Success") {
        setPending(false);
        setError(
          thrownErrorMessage(squashAtomCommandFailure(home), messages) ??
            gt("Could not check the path."),
        );
        return;
      }
      path = parseFileAddress(value, cwd, home.value.parentPath);
    }
    if (path === null) {
      setPending(false);
      setError(gt("Enter a file or folder path."));
      return;
    }
    const needsResolvedPath = addressTraversesParent(path);
    const result = await getMetadata(
      {
        environmentId,
        input: { paths: [path], ...(needsResolvedPath ? { resolvePath: true } : {}) },
      },
      { signal },
    );
    if (signal.aborted) return;
    setPending(false);
    if (result._tag !== "Success") {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
          gt("Could not check the path."),
      );
      return;
    }
    const entry = result.value.entries[0];
    if (!entry || entry.kind === "other") {
      setError(
        entry
          ? gt("This path is not a regular file or folder.")
          : gt("Could not find {path}. The path is missing or inaccessible.", { path }),
      );
      return;
    }
    const checkedPath = needsResolvedPath ? entry.resolvedPath : path;
    if (checkedPath === undefined) {
      setError(gt("Could not check the path."));
      return;
    }
    const target = fileAddressPanelPath(checkedPath, cwd);
    props.onClose(true);
    if (entry.kind === "directory") props.onNavigateFolder(target);
    else props.onOpenFile(target);
  };

  return {
    error,
    pending,
    openPath,
    reset: () => {
      request.current?.abort();
      setPending(false);
      setError(null);
    },
  };
}

export function FilePathInput(props: FilePathInputProps) {
  const { environmentId, cwd } = props;
  const gt = useGT();
  const messages = useMessages();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(props.absolutePath);
  const [typed, setTyped] = useState(false);
  const navigation = useFilePathNavigation(props);
  const { error, pending } = navigation;
  const errorId = useId();
  const highlighted = useRef<AddressSuggestion | undefined>(undefined);
  const home = useEnvironmentQuery(
    fileAddressNeedsHome(value)
      ? filesystemEnvironment.browse({ environmentId, input: { partialPath: "~/" } })
      : null,
    messages,
  );
  const address = parseFileAddress(value, cwd, home.data?.parentPath ?? null);
  const suggestions = useAddressSuggestions(environmentId, typed && !error ? address : null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus and select the newly mounted path input
  useLayoutEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const changeValue = (next: string) => {
    navigation.reset();
    highlighted.current = undefined;
    setTyped(true);
    setValue(next);
  };

  const popupOpen =
    typed &&
    !error &&
    (suggestions.items.length > 0 ||
      suggestions.hasMore ||
      suggestions.pending ||
      !!suggestions.error);
  return (
    <div
      className="relative min-w-0 flex-1"
      onKeyDownCapture={(event) => {
        if (event.nativeEvent.isComposing) return;
        const selected = popupOpen ? highlighted.current : undefined;
        if (event.key === "Escape") props.onClose(true);
        else if (event.key === "Enter") void navigation.openPath(value, selected?.path ?? address);
        else if (event.key === "Tab" && !event.shiftKey && popupOpen && suggestions.items[0]) {
          changeValue((selected ?? suggestions.items[0]).completion);
        } else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <Autocomplete<AddressSuggestion>
        items={suggestions.items}
        mode="none"
        highlightItemOnHover={false}
        value={value}
        open={popupOpen}
        onValueChange={(next, event) => {
          if (event.reason === "input-change") changeValue(next);
        }}
        onItemHighlighted={(item, event) => {
          if (event.reason === "keyboard" || item === undefined) highlighted.current = item;
        }}
        itemToStringValue={(item) => item.path}
      >
        <AutocompleteInput
          ref={inputRef}
          size="sm"
          aria-label={gt("File or folder path")}
          aria-invalid={error !== null || undefined}
          aria-describedby={error === null ? undefined : errorId}
          aria-busy={pending || undefined}
          onBlur={(event) => {
            if (!event.relatedTarget?.closest("[data-file-address-options]")) props.onClose(false);
          }}
        />
        <AutocompletePopup data-file-address-options>
          <AutocompleteList>
            {suggestions.items.map((item) => (
              <AutocompleteItem
                key={item.path}
                value={item}
                onClick={() => void navigation.openPath(value, item.path)}
              >
                {item.completion === item.path ? <FileIcon /> : <FolderIcon />}
                <span className="min-w-0 truncate">{item.name}</span>
              </AutocompleteItem>
            ))}
          </AutocompleteList>
          {suggestions.hasMore || suggestions.pending || suggestions.error ? (
            <div className="px-3 py-2 text-xs text-muted-foreground" role="status">
              {suggestions.error ??
                (suggestions.pending
                  ? gt("Loading folder…")
                  : gt("Type more to narrow the results."))}
            </div>
          ) : null}
        </AutocompletePopup>
      </Autocomplete>
      {error && (
        <div
          className="absolute top-full z-10 mt-1 w-full rounded-md border bg-popover p-2 text-xs text-destructive shadow-md"
          role="alert"
          id={errorId}
        >
          {error}
        </div>
      )}
    </div>
  );
}
