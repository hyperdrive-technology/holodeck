#!/usr/bin/env bash
# Pack every publishable package (after `pnpm run build`) into dist-release/.
# Publish with: node ../holodeck-sdk/scripts/private-release.mjs publish --out dist-release --yes
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sdk="$(cd "${HOLODECK_SDK_DIR:-$root/../holodeck-sdk}" && pwd)"
# Dependency order: a package is published after everything it depends on.
dirs=("$sdk/ts")
for p in physics editor-2.5d-react editor-2d-react viewer-3d-react flow-runtime provider-http provider-aws \
  library-cloud library-process library-discrete assets-aws cli; do
  dirs+=("$root/packages/$p")
done
exec node "$sdk/scripts/private-release.mjs" pack --out "$root/dist-release" "${dirs[@]}"
