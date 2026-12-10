import {
  AssetWorkspaceAssetNotFoundError,
  AuthFilesystemReadScope,
  EnvironmentAuthorizationError,
  EnvironmentId,
  ThreadId,
  type AuthSessionState,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  session: null as Pick<AuthSessionState, "authenticated" | "scopes"> | null,
  phase: "connected" as "connected" | "offline",
  assetAtom: {},
  mint: vi.fn(),
  assetQuery: vi.fn(),
  executeQuery: vi.fn(),
  preparedConnectionAtom: null as unknown,
  registry: null as AtomRegistry.AtomRegistry | null,
}));

vi.mock("react", () => ({
  useCallback: <A>(callback: A) => callback,
  useMemo: <A>(compute: () => A) => compute(),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomMount: () => undefined,
  useAtomSubscribe: () => undefined,
  useAtomValue: (atom: Atom.Atom<unknown>) =>
    state.registry !== null
      ? state.registry.get(atom)
      : atom === state.assetAtom
        ? AsyncResult.success({ relativeUrl: "/api/assets/image.png", expiresAt: 1 })
        : AsyncResult.initial(false),
}));
vi.mock("./session", () => ({
  environmentSession: {
    sessionStateAtom: () => ({}),
    preparedConnectionValueAtom: () => state.preparedConnectionAtom,
  },
  usePreparedConnection: () => ({ _tag: "Some", value: { httpBaseUrl: "https://host.test" } }),
}));
vi.mock("./presentation", () => ({
  useEnvironmentPresentation: () => ({
    isReady: true,
    presentation: { connection: { phase: state.phase, error: null } },
  }),
}));
vi.mock("./query", () => ({
  useEnvironmentQuery: () => ({ data: state.session, error: null }),
}));
vi.mock("./projectClones", () => ({ environmentProjectCloneListAtom: () => null }));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../connection/catalog", () => ({
  environmentCatalog: { sessionGenerationAtom: () => null },
}));
vi.mock("@t3tools/client-runtime/state/assets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/assets")>()),
  createAssetEnvironmentAtoms: () => ({ createUrl: state.assetQuery }),
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  executeAtomQuery: state.executeQuery,
}));
vi.mock("./use-atom-query-runner", () => ({ useAtomQueryRunner: () => state.mint }));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  return { ...gt, useMessages: () => gt.mFallback };
});

import { refreshAssetUrl, useRefreshAssetUrl, useAssetUrlState } from "./assets";
import { useWorkspaceFileAssetUrlState } from "../features/files/workspaceFileAssetUrl";

const environmentId = EnvironmentId.make("asset-environment");
const threadId = ThreadId.make("asset-thread");
const resource = { _tag: "media-file", threadId, path: "/repo/image.png" } as const;

beforeEach(() => {
  state.session = null;
  state.phase = "connected";
  state.assetQuery.mockReset().mockReturnValue(state.assetAtom);
  state.mint
    .mockReset()
    .mockResolvedValue(AsyncResult.success({ relativeUrl: "/api/assets/image.png", expiresAt: 1 }));
});

it.each(["workspace-file", "media-file"] as const)(
  "keeps %s loading until its file grant resolves",
  (_tag) => {
    expect(useAssetUrlState(environmentId, { ...resource, _tag })).toEqual({ _tag: "Loading" });
    expect(state.assetQuery).not.toHaveBeenCalled();

    state.session = { authenticated: true, scopes: [AuthFilesystemReadScope] };
    expect(useAssetUrlState(environmentId, { ...resource, _tag })).toEqual({
      _tag: "Success",
      expiresAt: 1,
      url: "https://host.test/api/assets/image.png",
    });
  },
);

it("hides host assets with a denied grant while preserving attachments", () => {
  state.session = { authenticated: true, scopes: [] };
  expect(useAssetUrlState(environmentId, resource)).toEqual({
    _tag: "Failure",
    reason: "missing-file-access",
  });
  expect(state.assetQuery).not.toHaveBeenCalled();
  expect(useAssetUrlState(environmentId, { _tag: "attachment", attachmentId: "upload" })).toEqual({
    _tag: "Success",
    expiresAt: 1,
    url: "https://host.test/api/assets/image.png",
  });
});

it("re-mints a workspace preview URL when the checkout changes at the same path", () => {
  const registry = AtomRegistry.make();
  state.registry = registry;
  state.session = { authenticated: true, scopes: [AuthFilesystemReadScope] };
  const minted = (nonce: string) =>
    AsyncResult.success({ relativeUrl: `/api/assets/image.png?token=${nonce}`, expiresAt: 1 });
  const answer = Atom.make(minted("first")).pipe(Atom.keepAlive);
  const reauthorize = vi.fn();
  state.assetQuery.mockReturnValue(Atom.readable((get) => get(answer), reauthorize));
  const readPreview = (revision: string) =>
    useWorkspaceFileAssetUrlState({
      cwd: "/repo",
      environmentId,
      relativePath: "image.png",
      threadId,
      revision,
    });

  try {
    expect(readPreview("10:0")).toMatchObject({
      _tag: "Success",
      url: "https://host.test/api/assets/image.png?token=first",
    });
    reauthorize.mockClear();
    readPreview("10:0");
    expect(reauthorize).not.toHaveBeenCalled();

    readPreview("11:0");
    expect(reauthorize).toHaveBeenCalledTimes(1);
    registry.set(answer, minted("second"));
    expect(readPreview("11:0")).toMatchObject({
      _tag: "Success",
      url: "https://host.test/api/assets/image.png?token=second",
    });
  } finally {
    state.registry = null;
    registry.dispose();
  }
});

it("lets the server authorize an explicit refresh before the client grant loads", async () => {
  await expect(useRefreshAssetUrl(environmentId, resource)()).resolves.toBe(
    "https://host.test/api/assets/image.png",
  );
  expect(state.mint).toHaveBeenCalledWith({ environmentId, input: { resource } });

  const denied = new EnvironmentAuthorizationError({
    message: "This connection cannot read host files.",
    requiredScope: AuthFilesystemReadScope,
  });
  state.mint.mockResolvedValue(AsyncResult.failure(Cause.fail(denied)));
  await expect(useRefreshAssetUrl(environmentId, resource)()).resolves.toBeNull();
});

it("rejects with the server's error and resolves null only without a connection", async () => {
  const missing = new AssetWorkspaceAssetNotFoundError({
    resource,
    checkedPath: "/repo/missing.png",
  });
  state.executeQuery.mockResolvedValue(AsyncResult.failure(Cause.fail(missing)));
  state.preparedConnectionAtom = Atom.make({
    _tag: "Some",
    value: { httpBaseUrl: "https://host.test" },
  });
  await expect(refreshAssetUrl(environmentId, resource)).rejects.toBe(missing);

  state.preparedConnectionAtom = Atom.make({ _tag: "None" });
  await expect(refreshAssetUrl(environmentId, resource)).resolves.toBeNull();
});
