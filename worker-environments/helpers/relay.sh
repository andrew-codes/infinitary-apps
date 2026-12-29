# Carries one orchestrator service: sh relay.sh <service> <loopback port>
# Listens on loopback inside and passes each connection out over this exec's
# own streams, as service frames. Needs BusyBox's nc; an image without it
# brings another relay that speaks the same frames.
service=$1
port=$2
children=
RELAY=$(mktemp -d) || exit 1
export RELAY service
trap 'kill $children; rm -rf "${RELAY:?}"' EXIT
trap 'exit 143' TERM INT HUP

# Two connections write at once, and a long line is more than one write.
cat >"$RELAY/say" <<'SAY'
while ! mkdir "$RELAY/lock" 2>/dev/null; do sleep 0.01; done
printf '%s\n' "$1" >"$RELAY/out"
rmdir "$RELAY/lock"
SAY

cat >"$RELAY/listen" <<'LISTEN'
while data=$(dd bs=24576 count=1 2>/dev/null | base64 | tr -d '\n') && [ -n "$data" ]; do
  sh "$RELAY/say" "{\"conn\":\"$conn\",\"data\":\"$data\"}"
done
sh "$RELAY/say" "{\"conn\":\"$conn\",\"end\":true}"
LISTEN

cat >"$RELAY/serve" <<'SERVE'
export conn=$$
sh "$RELAY/say" "{\"conn\":\"$conn\",\"open\":\"$service\"}"
# A background command loses its input, so the connection goes by another number.
exec 3<&0
setsid sh "$RELAY/listen" <&3 3<&- &
listener=$!
n=1
while [ -d "$RELAY" ]; do
  if [ -e "$RELAY/$conn.$n" ]; then
    cat "$RELAY/$conn.$n"
    rm -f "${RELAY:?}/${conn:?}.${n:?}"
    n=$((n + 1))
  elif [ -e "$RELAY/$conn.end" ] && [ "$(cat "$RELAY/$conn.end")" = "$n" ]; then
    break
  else
    sleep 0.02
  fi
done
rm -f "${RELAY:?}/${conn:?}.end"
# The connection closes only when nothing holds it, the listener's children included.
kill -- "-$listener" 2>/dev/null
SERVE

mkfifo "$RELAY/out"
# Held open both ways, so one writer's close never ends the copy.
exec 9<>"$RELAY/out"
cat <&9 &
children=$!
nc -lk -s 127.0.0.1 -p "$port" -e /bin/sh "$RELAY/serve" 9>&- &
children="$children $!"

while IFS= read -r line; do
  conn=${line#*\"conn\":\"}
  conn=${conn%%\"*}
  # Only digits reach the eval below.
  case $conn in '' | *[!0-9]*) continue ;; esac
  eval "n=\${n_$conn:-1}"
  case $line in
    *'"data":"'*)
      data=${line#*\"data\":\"}
      printf '%s' "${data%%\"*}" | base64 -d >"$RELAY/part"
      mv "$RELAY/part" "$RELAY/$conn.$n"
      eval "n_$conn=$((n + 1))"
      ;;
    *'"end":true'*)
      printf '%s' "$n" >"$RELAY/part"
      mv "$RELAY/part" "$RELAY/$conn.end"
      unset "n_$conn"
      ;;
  esac
done
