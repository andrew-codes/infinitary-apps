/**
 * Reading a file of lines a piece at a time, as a state machine: where the
 * next piece starts, and the bytes of a line whose end no piece has held yet.
 * However the file is cut into pieces, its lines and where they sit are the
 * same, and the state after a line's newline is the state a piece ending
 * there would leave, so a reader may stop between lines.
 */
export type LineScan = {
  /** Bytes of the file taken so far. */
  offset: number;
  /** The bytes after the last newline taken: a line still being written. */
  partial: Buffer;
};

/** A complete line without its newline, and where its first byte is in the file. */
export type ScannedLine = { at: number; bytes: Buffer };

export const lineScanStart = (): LineScan => ({ offset: 0, partial: Buffer.alloc(0) });

/** The state once a line has ended: nothing unfinished, and the next byte is past its newline. */
export const afterLine = (line: ScannedLine): LineScan => ({
  offset: line.at + line.bytes.length + 1,
  partial: Buffer.alloc(0),
});

/**
 * Take the file's next bytes: the lines they complete, oldest first, and the
 * state after them. The lines are views of the bytes given. The unfinished
 * line is a copy: a view would keep the whole piece alive for as long as the
 * state is held (INF-2392).
 */
export function takeBytes(
  scan: Readonly<LineScan>,
  fresh: Buffer,
): { lines: ScannedLine[]; next: LineScan } {
  const bytes = Buffer.concat([scan.partial, fresh]);
  const start = scan.offset - scan.partial.length;
  const lines: ScannedLine[] = [];
  let from = 0;
  for (let end = bytes.indexOf(0x0a); end >= 0; end = bytes.indexOf(0x0a, from)) {
    lines.push({ at: start + from, bytes: bytes.subarray(from, end) });
    from = end + 1;
  }
  return {
    lines,
    next: { offset: scan.offset + fresh.length, partial: Buffer.from(bytes.subarray(from)) },
  };
}
