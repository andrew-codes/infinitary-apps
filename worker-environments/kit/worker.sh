# A stand-in worker for the kit: sh worker.sh [journal folder]
# Speaks the shape of an ACP session and calls no model. It sends 32 messages:
# two answers, 17 updates, one permission request, 11 updates and the turn's
# end. With a journal folder it talks through the journal's files.
journal=$1
if [ -n "$journal" ]; then
  : >>"$journal/inbox.ndjson"
  mkfifo "$journal/in"
  tail -n +1 -f "$journal/inbox.ndjson" >"$journal/in" &
  exec <"$journal/in" >>"$journal/outbox.ndjson"
fi

update() {
  printf '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"step %d"}}}}\n' "$1"
}

while IFS= read -r line; do
  case $line in
    *'"method":"initialize"'*)
      printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}\n'
      ;;
    *'"method":"session/new"'*)
      printf '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s1"}}\n'
      ;;
    *'"method":"session/prompt"'*)
      step=1
      while [ $step -le 17 ]; do
        update $step
        step=$((step + 1))
      done
      printf '{"jsonrpc":"2.0","id":"ask","method":"session/request_permission","params":{"sessionId":"s1","options":[{"optionId":"allow","kind":"allow_once","name":"Allow"}]}}\n'
      ;;
    *'"id":"ask"'*'"optionId":"allow"'*)
      while [ $step -le 28 ]; do
        update $step
        step=$((step + 1))
      done
      printf '{"state":"completed","summary":"The stand-in finished."}\n' >"$WORKENV_HOME/result.json"
      printf '{"jsonrpc":"2.0","id":3,"result":{"stopReason":"end_turn"}}\n'
      break
      ;;
  esac
done
[ -z "$journal" ] || kill %1 2>/dev/null
exit 0
