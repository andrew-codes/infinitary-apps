#!/usr/bin/env bash
# Every shell command of the agent runs through here (CLAUDE_CODE_SHELL_PREFIX in agent.mjs), with
# the command as the one argument. It does what Claude Code's own credential scrub
# (CLAUDE_CODE_SUBPROCESS_ENV_SCRUB) does, which cannot be used: with it set, Claude Code forces its
# permission mode to "default", and auto mode's review of each command is gone.
set -u

while IFS='=' read -r -d '' name _; do
  case "$name" in
    *TOKEN* | *SECRET* | *PASSWORD* | *CREDENTIAL* | *API_KEY* | *AUTH*) unset "$name" 2>/dev/null ;;
  esac
done < <(env -0)

# On Linux the command sees only its own processes, so no other's environment or memory is there to
# read, and it can gain no rights through sudo. macOS and Windows have no such tool on the machine.
if [[ "$(uname -s)" == Linux ]]; then
  exec bwrap --dev-bind / / --unshare-pid --proc /proc --die-with-parent -- bash -c "$1"
fi
exec bash -c "$1"
