// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

async function ifMissing<A>(read: Promise<A>): Promise<A | undefined> {
  try {
    return await read;
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw cause;
  }
}

export async function findGitCheckout(cwd: string) {
  let root = (await ifMissing(NodeFSP.realpath(cwd))) ?? NodePath.resolve(cwd);
  while (true) {
    const dotGit = NodePath.join(root, ".git");
    const entry = await ifMissing(NodeFSP.stat(dotGit));
    if (entry?.isDirectory()) return { root, gitDir: dotGit };
    if (entry?.isFile()) {
      const contents = await ifMissing(NodeFSP.readFile(dotGit, "utf8"));
      const gitDir = contents?.match(/^gitdir: ([^\r\n]+)\r?\n?$/)?.[1];
      if (gitDir !== undefined) return { root, gitDir: NodePath.resolve(root, gitDir) };
    }
    const parent = NodePath.dirname(root);
    if (parent === root) return null;
    root = parent;
  }
}

export const readGitHead = (headPath: string) => ifMissing(NodeFSP.readFile(headPath, "utf8"));

export async function gitHeadRefPath(gitDir: string, head: string) {
  const ref = head.match(/^ref: (refs\/[\S ]+)\r?\n?$/)?.[1];
  if (ref === undefined || ref.split("/").includes("..") || ref.includes("\\")) return undefined;
  const common = await ifMissing(NodeFSP.readFile(NodePath.join(gitDir, "commondir"), "utf8"));
  const refDir =
    common === undefined || /^refs\/(bisect|worktree|rewritten)\//.test(ref)
      ? gitDir
      : NodePath.resolve(gitDir, common.trimEnd());
  return NodePath.join(refDir, ref);
}

async function statFingerprint(file: string) {
  const entry = await ifMissing(NodeFSP.stat(file, { bigint: true }));
  return entry === undefined
    ? null
    : `${entry.ino}:${entry.mtimeNs}:${entry.ctimeNs}:${entry.size}`;
}

export async function gitCheckoutFingerprint(gitDir: string) {
  const headPath = NodePath.join(gitDir, "HEAD");
  const [head, headStat, indexStat] = await Promise.all([
    readGitHead(headPath),
    statFingerprint(headPath),
    statFingerprint(NodePath.join(gitDir, "index")),
  ]);
  if (head === undefined) return null;
  const refPath = await gitHeadRefPath(gitDir, head);
  const ref =
    refPath === undefined ? undefined : await ifMissing(NodeFSP.readFile(refPath, "utf8"));
  const common =
    refPath !== undefined && ref === undefined
      ? await ifMissing(NodeFSP.readFile(NodePath.join(gitDir, "commondir"), "utf8"))
      : undefined;
  const packedRefs =
    refPath !== undefined && ref === undefined
      ? await statFingerprint(NodePath.resolve(gitDir, common?.trimEnd() ?? ".", "packed-refs"))
      : null;
  return JSON.stringify([gitDir, head, headStat, indexStat, ref, packedRefs]);
}
