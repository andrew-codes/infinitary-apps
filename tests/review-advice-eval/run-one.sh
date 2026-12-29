#!/bin/zsh
# Run one advisor on one case: run-one.sh <arm: codex|claude> <case>
# REVIEW_ADVICE_EVAL_MODEL names the model; without it, codex takes its sign-in's default, since a plan serves some models only.
# Reads the case folder build-cases.ts wrote and leaves the verdict, stream and timing under runs/.
set -u
ARM=$1 CASE=$2
BASE="${REVIEW_ADVICE_EVAL_DIR:?set REVIEW_ADVICE_EVAL_DIR to the eval scratch folder}"
DIR="$BASE/cases/$CASE" OUT="$BASE/runs/$ARM-$CASE" SCHEMA="$BASE/verdict.schema.json"
mkdir -p "$BASE/runs"
cd "$DIR" || exit 2
{ read -r SOURCE; read -r BASE_COMMIT; read -r HEAD_COMMIT; } < commits
# A copy of a large project takes about half a gigabyte, so each lives only for its own run.
trap 'rm -rf "$DIR/repo"' EXIT
trap 'exit 130' INT TERM HUP
make_copy() {
  rm -rf "$DIR/repo" && mkdir "$DIR/repo" && git -C "$DIR/repo" init -q || return 1
  local commit
  for commit in "$BASE_COMMIT" "$HEAD_COMMIT"; do
    git -C "$DIR/repo" rm -rqf --ignore-unmatch . || return 1
    (set -o pipefail; git -C "$SOURCE" archive "$commit" | tar -x -C "$DIR/repo") || return 1
    git -C "$DIR/repo" add -Af || return 1
    git -C "$DIR/repo" -c user.name=eval -c user.email=eval@localhost commit -q --no-verify --allow-empty -m "$commit" || return 1
  done
}
make_copy || { echo "no working copy for $CASE" >&2; exit 3; }
start=$(date +%s)
if [[ $ARM == codex ]]; then
  codex exec ${REVIEW_ADVICE_EVAL_MODEL:+-m "$REVIEW_ADVICE_EVAL_MODEL"} -c model_reasoning_effort='"high"' -s read-only -C "$DIR" \
    --skip-git-repo-check --ignore-user-config --ignore-rules --ephemeral --color never \
    --json --output-schema "$SCHEMA" -o "$OUT.verdict.json" - < brief.md > "$OUT.stream.jsonl" 2> "$OUT.stderr.txt"
  code=$?
else
  claude -p --model "${REVIEW_ADVICE_EVAL_MODEL:-claude-opus-5-6}" --safe-mode --restricted --strict-mcp-config \
    --tools "Read,Grep,Glob" --json-schema "$(cat "$SCHEMA")" --output-format json \
    < brief.md > "$OUT.stream.jsonl" 2> "$OUT.stderr.txt"
  code=$?
  python3 -c 'import json,sys; json.dump(json.load(open(sys.argv[1])).get("structured_output"), open(sys.argv[2], "w"))' \
    "$OUT.stream.jsonl" "$OUT.verdict.json"
fi
printf '{"exit":%d,"seconds":%d}\n' $code $(($(date +%s) - start)) > "$OUT.timing.json"
exit $code
