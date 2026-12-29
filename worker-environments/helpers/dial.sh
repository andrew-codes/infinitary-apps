# Joins this exec's own streams to one port on loopback inside: sh dial.sh <port>
# The other direction of a carried service, for a page or a server a command
# started inside. It writes one + once connected, and ends with 1 when nothing
# answers there. Needs perl or BusyBox's nc.
port=$1
# shellcheck disable=SC2016
if command -v perl >/dev/null 2>&1; then
  exec perl -e '
use strict;
use warnings;
use Socket;
my $port = shift;
my $socket;
for my $at (
  [PF_INET, pack_sockaddr_in($port, INADDR_LOOPBACK)],
  [PF_INET6, Socket::pack_sockaddr_in6($port, Socket::IN6ADDR_LOOPBACK())],
) {
  socket(my $try, $at->[0], SOCK_STREAM, 0) or next;
  if (connect($try, $at->[1])) { $socket = $try; last }
}
exit 1 unless $socket;
$SIG{PIPE} = "IGNORE";
syswrite(STDOUT, "+") or exit 0;
sub all { my ($to, $data) = @_; while (length $data) { my $n = syswrite($to, $data); defined $n or exit 0; substr($data, 0, $n) = "" } }
my $child = fork();
defined $child or exit 1;
if (!$child) {
  while (sysread(STDIN, my $data, 65536)) { all($socket, $data) }
  shutdown($socket, 1);
  exit 0;
}
while (sysread($socket, my $data, 65536)) { all(*STDOUT, $data) }
kill "TERM", $child;
exit 0;
' "$port"
fi
for address in 127.0.0.1 ::1; do
  nc -z "$address" "$port" 2>/dev/null || continue
  printf +
  exec nc "$address" "$port"
done
exit 1
