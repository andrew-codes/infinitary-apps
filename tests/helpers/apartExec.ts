import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * A stand-in for a driver's exec face whose inside is a folder of its own on
 * this computer: each command runs here with every mention of `outside`
 * turned into that environment's own folder, and turned back in what it
 * prints. So a path means one file to the app and another to a command, as
 * with a container that shares no folder, and work crosses only by the exec
 * stream. Answers where an environment's own copy of a path is.
 *
 * Both names are equally long, so a file that names one of its own paths
 * keeps its size on the way.
 *
 * A stop ends everything the command started, as the driver's own does
 * (exec.sh): one signal to the group misses a child being forked just then,
 * so it is sent until nobody is left.
 */
export function apartExec(script: string, outside: string) {
  const program = `${script}.pl`;
  writeFileSync(script, `exec perl '${program}' "$@"\n`);
  writeFileSync(program, PROGRAM.replace("<outside>", outside));
  return (id: string, path: string) => {
    const name = createHash("md5").update(id).digest("hex").slice(0, basename(outside).length);
    const inside = join(dirname(outside), name);
    mkdirSync(inside, { recursive: true });
    return path.replace(outside, inside);
  };
}

const PROGRAM = `use strict;
use Digest::MD5 'md5_hex';
my $outside = '<outside>';
my (%crossed, $id);
while ((my $word = shift @ARGV) ne '--') {
  if ($word eq '--env') { $crossed{shift @ARGV} = 1 } else { $id = $word }
}
my ($parent, $own) = $outside =~ m{^(.*/)(.*)$};
my $inside = $parent . substr(md5_hex($id), 0, length $own);
mkdir $inside;
for (keys %ENV) { delete $ENV{$_} if /^GIT_/ && !$crossed{$_} }
$ENV{HOME} = $inside;
s/\\Q$outside\\E/$inside/g for @ARGV;
pipe(my $out, my $in) or die;
my ($child, $stopped);
sub stop {
  $stopped = 1;
  return if !$child;
  setpgrp $child, $child;
  for my $turn (1 .. 100) {
    kill 'TERM', -$child;
    waitpid $child, 1;
    exit 143 if !kill 0, -$child;
    select undef, undef, undef, 0.01;
  }
  kill 'KILL', -$child;
  exit 143;
}
$SIG{TERM} = $SIG{INT} = \\&stop;
$child = fork;
if (!$child) {
  $SIG{TERM} = $SIG{INT} = 'DEFAULT';
  setpgrp;
  close $out;
  open STDOUT, '>&', $in or die;
  close $in;
  exec { $ARGV[0] } @ARGV or exit 127;
}
close $in;
close STDIN;
stop() if $stopped;
binmode STDOUT;
$| = 1;
while (1) {
  my $read = sysread $out, my $bytes, 65536;
  next if !defined $read && $!{EINTR};
  last if !$read;
  $bytes =~ s/\\Q$inside\\E/$outside/g;
  print $bytes;
}
waitpid $child, 0;
exit($? & 127 ? 128 + ($? & 127) : $? >> 8);
`;
