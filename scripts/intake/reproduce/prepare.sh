#!/usr/bin/env bash
# Installs and, with BUILD=true, builds the app in the current folder at the version checked out
# there, with that version's own package manager and no cache, for the agent and for the rerun.
set -euo pipefail

manager="$(node -p 'require("./package.json").packageManager.split("+")[0]')"
[[ "$manager" =~ ^pnpm@[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::package.json names no pnpm version"; exit 1; }
npm install --global --no-fund --no-audit "$manager"

if [[ "$RUNNER_OS" == Linux ]]; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq --no-install-recommends xvfb xauth libgtk-3-0 libnss3 libasound2t64 libgbm1
  # node-gyp reads the headers beside Node instead of fetching them (.github/actions/node-headers).
  root="$(dirname "$(dirname "$(node -p 'require("node:fs").realpathSync(process.execPath)')")")"
  export NPM_PACKAGE_CONFIG_NODE_GYP_NODEDIR="$root"
fi

# The lab drives only the desktop (docs/testing/phone-files.md).
INFINITARY_PHONE_FILES=skip pnpm install --frozen-lockfile
[[ "${BUILD:-true}" != true ]] || pnpm build
