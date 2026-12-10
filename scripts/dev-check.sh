#!/usr/bin/env bash
# Local check ladder for this repo: scripts/dev-check.sh [fast|push|full] [--base <ref>] [--list] [--e2e]
# Logic lives in scripts/dev-check.mjs (tested by scripts/dev-check.test.mjs); see TESTING.md.
set -euo pipefail
# Git exports GIT_DIR, GIT_INDEX_FILE, ... into hooks (this script is the pre-push hook). They override
# the cwd of every git child process, so a test's `git init` / `commit` in a temp dir would act on the
# REAL repository (core#360; holodeck#302 review). Clear them once; git finds the repository from the
# working directory as usual. Same list as GIT_LOCATION_VARS in scripts/lib/git-env.mjs (pinned by its test).
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_QUARANTINE_PATH
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/dev-check.mjs" "$@"
