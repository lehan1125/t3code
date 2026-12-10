import { unsetInheritedGitRepositoryEnv } from "./gitRepositoryEnv.ts";

// A test run started from `git bisect run`, `git rebase --exec` or a hook inherits GIT_DIR. Every git
// command a test or the code under test starts would then write into that repository.
for (const name of Object.keys(
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Test setup runs in Node, but jsdom resolves imports for the browser.
  unsetInheritedGitRepositoryEnv(process.env, process.platform),
)) {
  delete process.env[name];
}
