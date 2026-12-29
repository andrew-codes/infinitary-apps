# Attaches to a worker's journal: sh attach.sh <journal folder> <last seq seen>
# Prints each later outbox message as a journal frame, and appends each line it
# reads to the inbox. Ends with 65 when the outbox holds fewer messages than
# were seen, as after a new environment took the place of the old one. Needs a
# POSIX shell and tail.
dir=$1
seq=$2
: >>"$dir/outbox.ndjson"
if [ "$(($(wc -l <"$dir/outbox.ndjson")))" -lt "$seq" ]; then
  echo "the outbox holds fewer than $seq messages" >&2
  exit 65
fi
# read returns only whole lines, so a message still being written waits.
tail -n "+$((seq + 1))" -f "$dir/outbox.ndjson" | while IFS= read -r line; do
  seq=$((seq + 1))
  printf '{"seq":%d,"message":%s}\n' "$seq" "$line"
done &
# Copied line by line: a stream that drops mid-message leaves no half line.
while IFS= read -r line; do printf '%s\n' "$line" >>"$dir/inbox.ndjson"; done
wait
