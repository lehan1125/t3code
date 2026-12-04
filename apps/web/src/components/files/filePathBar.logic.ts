import type { ProjectEntry } from "@t3tools/contracts";
import {
  getBrowseDirectoryPath,
  getBrowseLeafPathSegment,
} from "@t3tools/client-runtime/state/projects";
import {
  isAbsolutePath,
  isWindowsAbsolutePath,
  normalizeProjectPathForDispatch,
  resolvePastedPath,
  resolveWorkspaceFilePath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";

const MAX_SUGGESTIONS = 8;

function usesHome(path: string): boolean {
  return path === "~" || /^~[/\\]/.test(path);
}

function unquoteAddress(value: string): string {
  const text = resolvePastedPath("", value.trim());
  const match = /^(['"])(.+)\1$/.exec(text);
  if (!match?.[2]) return text;
  return match[1] === "'" ? match[2].replaceAll("'\\''", "'") : match[2];
}

export function parseFileAddress(value: string, cwd: string, home: string | null) {
  const text = unquoteAddress(value);
  if (text === "") return null;
  if (!usesHome(text)) {
    return /^[a-zA-Z]:$/.test(text) ? `${text}\\` : resolveWorkspaceFilePath(text, cwd);
  }
  if (home === null) return null;
  if (text === "~") return home;
  return resolveWorkspaceFilePath(text.slice(2), home);
}

export function fileAddressNeedsHome(value: string): boolean {
  return usesHome(unquoteAddress(value));
}

export function addressTraversesParent(path: string): boolean {
  return (isWindowsAbsolutePath(path) ? path.split(/[/\\]/) : path.split("/")).includes("..");
}

export function fileAddressDirectory(address: string) {
  return {
    directory: normalizeProjectPathForDispatch(getBrowseDirectoryPath(address)),
    prefix: getBrowseLeafPathSegment(address),
  };
}

export function fileAddressSuggestions(
  listing: { readonly entries: ReadonlyArray<ProjectEntry>; readonly truncated: boolean },
  target: ReturnType<typeof fileAddressDirectory>,
) {
  const prefix = target.prefix.normalize("NFC").toLowerCase();
  const matching = listing.entries
    .filter((entry) => entry.path.normalize("NFC").toLowerCase().startsWith(prefix))
    .toSorted((a, b) =>
      a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === "directory" ? -1 : 1,
    );
  return {
    items: matching.slice(0, MAX_SUGGESTIONS).map((entry) => {
      const path = resolveWorkspaceFilePath(entry.path, target.directory);
      return {
        path,
        name: entry.path,
        completion:
          entry.kind === "directory" ? `${path}${isWindowsAbsolutePath(path) ? "\\" : "/"}` : path,
      };
    }),
    hasMore: listing.truncated || matching.length > MAX_SUGGESTIONS,
  };
}

export function fileAddressPanelPath(path: string, cwd: string): string {
  if (!isAbsolutePath(path) || addressTraversesParent(path)) return path;
  const relative = workspaceRelativeFilePath(path, cwd);
  if (relative === null) return normalizeProjectPathForDispatch(path);
  return relative
    .split("/")
    .filter((part) => part && part !== ".")
    .join("/");
}
