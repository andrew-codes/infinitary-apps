#!/usr/bin/env bash
# Installs what an intake shadow job needs to run Claude Code, into the folder given.
# Bubblewrap comes first: with CLAUDE_CODE_SUBPROCESS_ENV_SCRUB set (agent.mjs), Claude Code on
# Linux refuses to start without it, and GitHub's Ubuntu image has none.
set -euo pipefail

sudo apt-get update -qq
sudo apt-get install -y -qq --no-install-recommends bubblewrap
npm install --prefix "$1" --no-save --no-package-lock "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION:?}"
