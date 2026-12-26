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

echo "== holodeck-sdk"
build_in "$sdk"
if [[ "$mode" == check ]]; then
  (cd "$sdk" && pnpm type-check && pnpm exec vitest run && pnpm run smoke:dist && pnpm run validate:schema)
  (cd "$root" && node --test "scripts/**/*.test.mjs")
  (cd "$sdk/.." && node --test "scripts/**/*.test.mjs")
fi

for p in "${packages[@]}" mcp; do
  [[ "$mode" == build && "$p" == mcp ]] && continue # private, never published
  echo "== packages/$p"
  if [[ "$mode" == build ]]; then
    build_in "$root/packages/$p"
  elif [[ -z "${HOLODECK_CHROMIUM:-}" && "$p" == editor-2.5d-react ]]; then
    # ci-package.sh requires Chrome for check:vite-consumer; run its other steps here.
    (cd "$root/packages/$p" && pnpm install --frozen-lockfile && pnpm type-check && pnpm exec vitest run &&
      pnpm build && node ../../scripts/smoke-dist.mjs . && node --no-deprecation scripts/smoke-holodeck-package.mjs)
  else
    "$root/scripts/ci-package.sh" "$p"
  fi
done

if [[ "$mode" == check ]]; then
  echo "== apps/studio"
  (cd "$root/apps/studio" && pnpm install --frozen-lockfile && pnpm type-check && pnpm exec vitest run && pnpm build)
fi
echo "check-all: $mode OK"
