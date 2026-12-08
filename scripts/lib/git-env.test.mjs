/**
 * Regression tests for git's repository variables leaking into dev-check and its tests
 * (holodeck#302 review; the same bug as core#360). Git exports GIT_DIR & co. into the pre-push hook,
 * which runs scripts/dev-check.sh; a test that ran `git init` / `config` / `commit` in a temp dir
 * then committed to and reconfigured the REAL repository. Pinned here: the helper strips the
 * variables, dev-check.sh clears them, dev-check.mjs hands none to its steps, the scripts tests leave
 * an exported GIT_DIR's repository untouched, and no test shells out to git without the helper.
 *
 *   node --test "scripts/**\/*.test.mjs"
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { test } from 'node:test';

import { REPO_ROOT, stepEnv } from '../dev-check.mjs';
import { envWithoutGitLocation, git, GIT_LOCATION_VARS } from './git-env.mjs';

const withTmp = (prefix, fn) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

/** A scratch repository with one commit, standing in for the real repo a hook would point GIT_DIR at. */
function scratchRepo(root) {
  const repo = join(root, 'real');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'owner@example.com');
  git(repo, 'config', 'user.name', 'Owner');
  git(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'base');
  return repo;
}

/** What a hook-polluted repo would show: HEAD, commit count, identity, bareness and branches. */
const fingerprint = (repo) => ({
  head: git(repo, 'rev-parse', 'HEAD'),
  commits: git(repo, 'rev-list', '--count', '--all'),
  name: git(repo, 'config', 'user.name'),
  bare: git(repo, 'rev-parse', '--is-bare-repository'),
  branches: git(repo, 'branch', '--format=%(refname:short)'),
});

test('envWithoutGitLocation: removes every repository-location variable, keeps the rest, never mutates its input', () => {
  const input = { PATH: '/bin', HOME: '/h', GIT_TERMINAL_PROMPT: '0' };
  for (const name of GIT_LOCATION_VARS) input[name] = `/x/${name}`;
  const clean = envWithoutGitLocation(input);
  assert.deepEqual(clean, { PATH: '/bin', HOME: '/h', GIT_TERMINAL_PROMPT: '0' });
  assert.equal(input.GIT_DIR, '/x/GIT_DIR');
});

test('git(): a fixture repository is created where cwd says, even when GIT_DIR points elsewhere (the hook case)', () => {
  withTmp('git-env-decoy-', (root) => {
    const decoy = join(root, 'decoy-git-dir');
    const repo = join(root, 'repo');
    mkdirSync(repo);
    const saved = { dir: process.env.GIT_DIR, index: process.env.GIT_INDEX_FILE };
    process.env.GIT_DIR = decoy;
    process.env.GIT_INDEX_FILE = join(decoy, 'index');
    try {
      git(repo, 'init', '-q', '-b', 'main');
      git(repo, 'config', 'user.email', 't@example.com');
      git(repo, 'config', 'user.name', 't');
      git(repo, 'config', 'commit.gpgsign', 'false');
      writeFileSync(join(repo, 'a.txt'), 'a\n');
      git(repo, 'add', '.');
      git(repo, 'commit', '-qm', 'fixture');
      assert.equal(git(repo, 'rev-parse', '--is-bare-repository'), 'false');
      assert.ok(existsSync(join(repo, '.git')), 'the repository is repo/.git');
      assert.ok(!existsSync(decoy), 'the exported GIT_DIR was never touched');
    } finally {
      for (const [k, v] of [['GIT_DIR', saved.dir], ['GIT_INDEX_FILE', saved.index]]) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

test('dev-check.sh clears the repository-location variables before it starts node (the pre-push hook case)', () => {
  withTmp('git-env-stub-', (root) => {
    // A stand-in `node` that prints what it inherited: dev-check.sh `exec`s node, so this is what
    // dev-check.mjs, every step and every test would see.
    const bin = join(root, 'bin');
    mkdirSync(bin);
    const stub = join(bin, 'node');
    writeFileSync(stub, `#!/bin/sh\n${GIT_LOCATION_VARS.map((n) => `printf '${n}=%s\\n' "\${${n}-unset}"`).join('\n')}\n`);
    chmodSync(stub, 0o755);
    const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` };
    for (const name of GIT_LOCATION_VARS) env[name] = `/hook/${name}`;
    const r = spawnSync('bash', [join(REPO_ROOT, 'scripts/dev-check.sh'), '--list'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split('\n'), GIT_LOCATION_VARS.map((n) => `${n}=unset`));
  });
});

test('dev-check.sh unsets exactly GIT_LOCATION_VARS (one list, two languages)', () => {
  const sh = readFileSync(join(REPO_ROOT, 'scripts/dev-check.sh'), 'utf8');
  const line = sh.split('\n').find((l) => l.startsWith('unset '));
  assert.ok(line, 'dev-check.sh has an `unset` line');
  assert.deepEqual(line.split(/\s+/).slice(1), [...GIT_LOCATION_VARS]);
});

test('stepEnv: a dev-check step never inherits the repository-location variables; its own env still applies', () => {
  const parent = { PATH: '/bin', HOLODECK_CHROMIUM: '/chrome' };
  for (const name of GIT_LOCATION_VARS) parent[name] = `/hook/${name}`;
  const env = stepEnv({ env: { CI: 'true' } }, parent);
  for (const name of GIT_LOCATION_VARS) assert.equal(env[name], undefined, name);
  assert.deepEqual(env, { PATH: '/bin', HOLODECK_CHROMIUM: '/chrome', CI: 'true' });
});

test('the scripts tests that build git fixtures leave an exported GIT_DIR repository untouched', () => {
  withTmp('git-env-hook-', (root) => {
    const repo = scratchRepo(root);
    const before = fingerprint(repo);
    // Exactly what a pre-push hook from a linked worktree exports, pointed at the scratch repo.
    // NODE_TEST_CONTEXT is dropped so the child runs as a normal `node --test`, not as our subtest.
    const env = { ...process.env, GIT_DIR: join(repo, '.git'), GIT_WORK_TREE: repo };
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(
      process.execPath,
      ['--test', '--test-reporter=tap', '--test-name-pattern=^(changedFiles|CLI: PR diff)', join(REPO_ROOT, 'scripts/dev-check.test.mjs'), join(REPO_ROOT, 'scripts/ci-scope.test.mjs')],
      { cwd: REPO_ROOT, env, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^# pass 2$/m, 'both fixture tests ran');
    assert.deepEqual(fingerprint(repo), before);
  });
});

// A raw execFileSync('git', …) / spawnSync('git', …) / execSync('git …') in a test inherits whatever
// repository a hook exported. Use git() / envWithoutGitLocation() from scripts/lib/git-env.mjs.
const RAW_GIT = /\b(?:execFileSync|execFile|spawnSync|spawn|execSync|exec)\(\s*['"`]git\b/;
const USES_HELPER = /from\s+['"](?:\.{1,2}\/)+(?:[\w.-]+\/)*git-env\.mjs['"]/;

const TEST_GLOBS = ['*.test.mjs', '*.test.js', '*.test.ts', '*.test.tsx'];
const UNTRACKED_DIRS = new Set(['node_modules', 'dist', '.git', '.worktrees', '.dev-check', 'test-results', 'playwright-report']);

/**
 * Test files in the repo: `git ls-files` in a checkout, else a walk of the tree. boat-test.sh
 * uploads the working tree without `.git`, where ls-files fails (caught on boat, 2026-12-09).
 */
function testFiles() {
  try {
    return git(REPO_ROOT, 'ls-files', ...TEST_GLOBS).split('\n').filter(Boolean);
  } catch {
    return globSync(TEST_GLOBS.map((g) => `**/${g}`), { cwd: REPO_ROOT, exclude: (name) => UNTRACKED_DIRS.has(basename(name)) });
  }
}

test('every tracked test file that runs git goes through scripts/lib/git-env.mjs', () => {
  const files = testFiles().filter((f) => f !== 'scripts/lib/git-env.test.mjs');
  assert.ok(files.includes('scripts/dev-check.test.mjs'), `test files found (${files.length})`);
  const offenders = files.filter((f) => {
    const text = readFileSync(join(REPO_ROOT, f), 'utf8');
    return RAW_GIT.test(text) && !USES_HELPER.test(text);
  });
  assert.deepEqual(offenders, [], 'run git through git() from scripts/lib/git-env.mjs (holodeck#302, core#360)');
});

test('the raw-git matcher catches the forms it exists for, and the helper import is recognised', () => {
  for (const raw of ["execFileSync('git', ['init'])", 'spawnSync("git", args)', "execSync('git status')", "execFileSync(\n  'git',"]) {
    assert.ok(RAW_GIT.test(raw), raw);
  }
  assert.ok(!RAW_GIT.test("execFileSync('gitleaks', [])"));
  assert.ok(USES_HELPER.test("import { git } from './lib/git-env.mjs';"));
  assert.ok(USES_HELPER.test("import { git } from '../../scripts/lib/git-env.mjs';"));
});
