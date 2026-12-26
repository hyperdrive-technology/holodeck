#!/usr/bin/env bash
# The one build-and-test command for the whole repository (root package.json):
#
#   pnpm run check        install, type-check, test, build and smoke every project
#   pnpm run build        install and build only
#
# Needs holodeck-sdk checked out beside this repository (or HOLODECK_SDK_DIR).
# Runs serially, in dependency order. Render tests run only when HOLODECK_CHROMIUM
# names a Chrome with WebGPU; otherwise they are skipped and that is printed.
# packages/cli is excluded: it has no src/index.ts, so it cannot build.
set -euo pipefail

mode="${1:-check}"
[[ "$mode" == check || "$mode" == build ]] || { echo "usage: check-all.sh [check|build]" >&2; exit 2; }
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sdk="$(cd "${HOLODECK_SDK_DIR:-$root/../holodeck-sdk}/ts" && pwd)"

if [[ -z "${HOLODECK_CHROMIUM:-}" ]]; then
  export HOLODECK_SKIP_RENDER_TESTS="${HOLODECK_SKIP_RENDER_TESTS:-1}"
  echo "check-all: HOLODECK_CHROMIUM unset: render tests and the Vite consumer check are skipped"
fi

# Dependency order: `file:` dependencies are copied at install time, so build before dependents install.
packages=(physics editor-2.5d-react editor-2d-react viewer-3d-react flow-runtime provider-http provider-aws
  library-cloud library-process library-discrete assets-aws)

build_in() { (cd "$1" && pnpm install --frozen-lockfile && pnpm build); }

# Every project runs even after a failure; the failures are listed at the end and fail the command.
failed=()
run() {
  local name="$1" status
  shift
  echo "== $name"
  set +e
  (set -e; "$@")
  status=$?
  set -e
  [[ $status -eq 0 ]] || failed+=("$name")
}

check_sdk() {
  build_in "$sdk"
  [[ "$mode" == check ]] || return 0
  cd "$sdk"
  pnpm type-check
  pnpm exec vitest run
  pnpm run smoke:dist
  pnpm run validate:schema
  cd "$sdk/.." && node --test "scripts/**/*.test.mjs"
  cd "$root" && node --test "scripts/**/*.test.mjs"
}

check_package() {
  local p="$1"
  if [[ "$mode" == build ]]; then
    build_in "$root/packages/$p"
  elif [[ -z "${HOLODECK_CHROMIUM:-}" && "$p" == editor-2.5d-react ]]; then
    # ci-package.sh requires Chrome for check:vite-consumer; run its other steps here.
    # Build first, so that dependents can still be checked when a test fails.
    cd "$root/packages/$p"
    pnpm install --frozen-lockfile
    pnpm build
    node ../../scripts/smoke-dist.mjs .
    node --no-deprecation scripts/smoke-holodeck-package.mjs
    pnpm type-check
    pnpm exec vitest run
  else
    "$root/scripts/ci-package.sh" "$p"
  fi
}

check_studio() {
  cd "$root/apps/studio"
  pnpm install --frozen-lockfile
  pnpm type-check
  pnpm exec vitest run
  pnpm build
}

run holodeck-sdk check_sdk
for p in "${packages[@]}"; do run "packages/$p" check_package "$p"; done
if [[ "$mode" == check ]]; then
  # Studio first: mcp bundles modules from apps/studio/src, which resolve from the studio's install.
  run apps/studio check_studio
  run packages/mcp check_package mcp # private, never published
fi

if ((${#failed[@]})); then
  echo "check-all: $mode FAILED: ${failed[*]}" >&2
  exit 1
fi
echo "check-all: $mode OK"
