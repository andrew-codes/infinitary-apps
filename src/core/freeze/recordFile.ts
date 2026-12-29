/**
 * How the freeze recorder writes its records (docs/freeze-recorder.md, "The
 * record", "The minute pass's steps" and "The per-version tally"), as source
 * the threads that write them run (./recordWriter.ts, ./freezeTally.ts), which
 * have `fs` in scope. It loads nothing, as the watchdog does.
 *
 * A day of minute passes measured 38 MB on one alpha user's computer, and
 * asking for one text that size while memory was short ended the whole app
 * (INF-17458). So nothing here joins a record: a pass is appended, a trim
 * copies pieces, and a rewrite hands over each line's own bytes.
 */
// i18n-exempt: code the recorder's thread runs
export const RECORD_FILE_SOURCE = String.raw`
const PIECE_BYTES = 256 * 1024;

// Replaces a record atomically: a crash leaves the record as it stood before
// or whole. The lines go to the disk in one call as bytes of their own, since
// a call for each took five times as long.
function replaceRecord(path, lines) {
  const pieces = lines.map((line) => Buffer.from(line + "\n"));
  const bytes = pieces.reduce((sum, piece) => sum + piece.length, 0);
  const file = fs.openSync(path + ".next", "w", 0o600);
  try {
    if (fs.writevSync(file, pieces) !== bytes) throw new Error("the disk took part of the record");
  } finally {
    fs.closeSync(file);
  }
  fs.renameSync(path + ".next", path);
}

// How many whole lines a file holds and where the last one ends, reading no
// further than "until" lines.
async function measureLines(file, until) {
  const piece = Buffer.allocUnsafe(PIECE_BYTES);
  let count = 0;
  let end = 0;
  for (let from = 0; ; ) {
    const { bytesRead } = await file.read(piece, 0, piece.length, from);
    if (bytesRead === 0) return { count, end };
    const read = piece.subarray(0, bytesRead);
    for (let at = read.indexOf(10); at >= 0; at = read.indexOf(10, at + 1)) {
      count += 1;
      end = from + at + 1;
      if (count === until) return { count, end };
    }
    from += bytesRead;
  }
}

// A record that only grows at its end. It answers the function that adds one
// line, whose calls the caller makes in turn. The file keeps at least its
// newest maxLines lines, and is cut back to them once a tenth over, so it is
// copied rarely. A crash in an append can leave part of that one line at the
// end, with no newline after it, which the next run's first append removes; a
// crash in a trim leaves the record untouched.
function appendingTo(path, maxLines) {
  const next = path + ".next";
  // Unknown until the file is read, and again after a failed write, which can
  // leave part of a line as a crash can.
  let count = -1;

  async function mend() {
    await fs.promises.rm(next, { force: true });
    let file;
    try {
      file = await fs.promises.open(path, "r");
    } catch (error) {
      if (error.code === "ENOENT") return 0;
      throw error;
    }
    try {
      const whole = await measureLines(file, Infinity);
      // By path: Windows refuses to shorten a file opened to append.
      if ((await file.stat()).size > whole.end) await fs.promises.truncate(path, whole.end);
      return whole.count;
    } finally {
      await file.close();
    }
  }

  async function trim() {
    const from = await fs.promises.open(path, "r");
    try {
      const to = await fs.promises.open(next, "w", 0o600);
      try {
        const piece = Buffer.allocUnsafe(PIECE_BYTES);
        let { end: at } = await measureLines(from, count - maxLines);
        for (;;) {
          const { bytesRead } = await from.read(piece, 0, piece.length, at);
          if (bytesRead === 0) break;
          await to.writeFile(piece.subarray(0, bytesRead));
          at += bytesRead;
        }
      } finally {
        await to.close();
      }
    } finally {
      await from.close();
    }
    // After both closes: Windows refuses to replace an open file.
    await fs.promises.rename(next, path);
    count = maxLines;
  }

  return async (line) => {
    try {
      if (count < 0) count = await mend();
      await fs.promises.appendFile(path, line + "\n", { mode: 0o600 });
      count += 1;
      if (count > maxLines + Math.ceil(maxLines / 10)) await trim();
    } catch {
      count = -1;
    }
  };
}
`;
