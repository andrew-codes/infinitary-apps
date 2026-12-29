import { Duplex } from "node:stream";
import type { Exec } from "../../../worker-environments/lib/client.ts";

/**
 * A connection to a port on loopback inside a container, over the exec stream
 * of the helper that joins it (`RelayInside.dial`). Like a socket it emits
 * `connect` once something there answered, and `error` when nothing did.
 */
export function dialInside(started: Promise<Exec>, port: number): Duplex {
  let end: (() => void) | undefined;
  let input: NodeJS.WritableStream | undefined;
  let output: NodeJS.ReadableStream | undefined;
  let open = false;
  let early: (() => void) | undefined;

  const socket = new Duplex({
    read() {
      output?.resume();
    },
    write(chunk, _encoding, done) {
      const send = () => input?.write(chunk, () => done());
      if (open) send();
      else early = send;
    },
    final(done) {
      const finish = () => {
        input?.end();
        done();
      };
      if (open) finish();
      else early = finish;
    },
    destroy(error, done) {
      end?.();
      done(error);
    },
  });

  void started.then(
    ({ child, ended }) => {
      end = () => child.kill("SIGTERM");
      if (socket.destroyed) return end();
      input = child.stdin as NodeJS.WritableStream;
      output = child.stdout as NodeJS.ReadableStream;
      input.on("error", () => {});
      child.stderr?.resume();
      output.on("data", (data: Buffer) => {
        let rest = data;
        if (!open) {
          open = true;
          rest = data.subarray(1);
          socket.emit("connect");
          early?.();
        }
        if (rest.length > 0 && !socket.push(rest)) output?.pause();
      });
      output.on("end", () => {
        if (open) socket.push(null);
      });
      void ended.then(({ failure }) => {
        if (open) return;
        // A failure of the runtime itself says nothing of the port.
        const refused = failure ? {} : { code: "ECONNREFUSED" };
        // i18n-exempt: a refused connection's message, read by the browser's own code
        const why = failure?.message ?? `nothing answers on port ${port} inside`;
        socket.destroy(Object.assign(new Error(why), refused));
      });
    },
    (error: Error) => socket.destroy(error),
  );
  return socket;
}
