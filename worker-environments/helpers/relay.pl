# Carries one orchestrator service: perl relay.pl <service> <loopback port>
# The same relay as relay.sh, in the same frames, for images whose nc cannot
# listen for a program. It uses only what Debian's smallest perl holds.
use strict;
use warnings;
use Socket;

my ($service, $port) = @ARGV;
my $most = 16 * 1024 * 1024;
socket(my $listener, PF_INET, SOCK_STREAM, 0) or die "socket: $!\n";
setsockopt($listener, SOL_SOCKET, SO_REUSEADDR, 1);
bind($listener, sockaddr_in($port, INADDR_LOOPBACK)) or die "bind: $!\n";
listen($listener, 128) or die "listen: $!\n";
$SIG{PIPE} = 'IGNORE';
$| = 1;

# For each connection: its socket, what waits to be written to it, and which
# side has ended.
my (%open, $next, $lines);
$next = 1;
$lines = '';

# Perl's own pack writes uuencoded text: the same bits in another alphabet, by
# lines. MIME::Base64 is not in Debian's smallest perl.
sub encoded {
  my $text = pack('u', $_[0]);
  $text =~ s/^.//mg;
  $text =~ tr/\n//d;
  $text =~ tr|` -_|AA-Za-z0-9+/|;
  my $pad = (3 - length($_[0]) % 3) % 3;
  substr($text, -$pad) = '=' x $pad if $pad;
  return $text;
}
sub decoded {
  my ($text) = @_;
  $text =~ tr|A-Za-z0-9+/||cd;
  $text =~ tr|A-Za-z0-9+/| -_|;
  my $data = '';
  $data .= unpack('u', chr(32 + int(length($1) * 3 / 4)) . $1) while $text =~ /(.{1,60})/gs;
  return $data;
}

sub say_frame { print STDOUT "{\"conn\":\"$_[0]\",$_[1]}\n" or exit 0 }

sub settle {
  my ($conn) = @_;
  my $one = $open{$conn} or return;
  return if length $one->{waits};
  shutdown($one->{socket}, 1) if $one->{ended} && !$one->{shut}++;
  return unless $one->{ended} && $one->{read};
  close $one->{socket};
  delete $open{$conn};
}

while (1) {
  my ($reads, $writes) = ('', '');
  my $waiting = 0;
  $waiting += length $_->{waits} for values %open;
  # A service that sends faster than the connection reads waits here, not in memory.
  vec($reads, fileno(STDIN), 1) = 1 if $waiting < $most;
  vec($reads, fileno($listener), 1) = 1;
  for my $one (values %open) {
    vec($reads, fileno($one->{socket}), 1) = 1 unless $one->{read};
    vec($writes, fileno($one->{socket}), 1) = 1 if length $one->{waits};
  }
  next if select($reads, $writes, undef, undef) < 0;

  if (vec($reads, fileno($listener), 1) && accept(my $socket, $listener)) {
    my $conn = $next++;
    $open{$conn} = { socket => $socket, waits => '', read => 0, ended => 0, shut => 0 };
    say_frame($conn, "\"open\":\"$service\"");
  }

  for my $conn (keys %open) {
    my $one = $open{$conn};
    if (length $one->{waits} && vec($writes, fileno($one->{socket}), 1)) {
      # A blocking write of more than the socket takes would hold every other connection.
      my $sent = send($one->{socket}, substr($one->{waits}, 0, 65536), 0x40);
      if (defined $sent) { substr($one->{waits}, 0, $sent) = '' }
      elsif (!$!{EAGAIN} && !$!{EINTR}) { $one->{waits} = '' }
    }
    if (!$one->{read} && vec($reads, fileno($one->{socket}), 1)) {
      my $got = sysread($one->{socket}, my $data, 24576);
      if ($got) { say_frame($conn, '"data":"' . encoded($data) . '"') }
      else { $one->{read} = 1; say_frame($conn, '"end":true') }
    }
    settle($conn);
  }

  next unless vec($reads, fileno(STDIN), 1);
  # The orchestrator's end closed, and every connection with it.
  sysread(STDIN, $lines, 262144, length $lines) or exit 0;
  while ($lines =~ s/^([^\n]*)\n//) {
    my $line = $1;
    my ($conn) = $line =~ /"conn":"(\d+)"/ or next;
    my $one = $open{$conn} or next;
    if ($line =~ /"data":"([^"]*)"/) { $one->{waits} .= decoded($1) }
    elsif ($line =~ /"end":true/) { $one->{ended} = 1 }
    settle($conn);
  }
}
