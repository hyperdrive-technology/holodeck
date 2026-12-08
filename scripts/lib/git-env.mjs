/**
 * Run `git` without inheriting the caller's repository location.
 *
 * Git exports GIT_DIR, GIT_INDEX_FILE, ... into hooks and into everything a hook runs (from a linked
 * worktree it always exports GIT_DIR), and those variables override the `cwd` of every git child
 * process. `scripts/dev-check.sh` is the pre-push hook, so a test that ran `git init` / `config` /
 * `commit` in a temp dir would act on the REAL repository instead: stray commits on the pushing
 * branch and `user.name` rewritten in the shared config (core#360, the same bug in core's dev-check;
 * reproduced here by the holodeck#302 review). Three layers, each pinned by `git-env.test.mjs`:
 *   1. `dev-check.sh` unsets the variables before it starts node;
 *   2. `dev-check.mjs` strips them from every step it starts and every git call it makes (covers a
 *      direct `node scripts/dev-check.mjs` run);
 *   3. tests run git through `git()` / `envWithoutGitLocation()` from here (a test started any other
 *      way, e.g. from an IDE task inside a hook); a lint test fails on a raw git call in a test file.
 */
import { execFileSync } from 'node:child_process';

/** The variables that tell git where the repository, index and object store are. Keep in sync with dev-check.sh. */
export const GIT_LOCATION_VARS = Object.freeze([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_PREFIX',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_QUARANTINE_PATH',
]);

/** `env` without the repository-location variables (a copy; `env` is not modified). */
export function envWithoutGitLocation(env = process.env) {
  const clean = { ...env };
  for (const name of GIT_LOCATION_VARS) delete clean[name];
  return clean;
}

/** `git <args>` in `cwd`, trimmed stdout; the repository is found from `cwd` only. */
export function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: envWithoutGitLocation() }).trim();
}
