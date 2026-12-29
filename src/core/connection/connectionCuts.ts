import { CONNECTION_CLOSE, REMOVAL_NOTICE } from "@shared/connection";
import { WebSocket } from "ws";
import type { Client } from "./connectionState";
import type { ConnectionOptions } from "./connectionTypes";
import { contractChange, listsChange } from "./contractChanges";
import * as controlOff from "./controlOff";

/** A device hears its removal as a frame and closes itself (`removal-notice.md`). */
const REMOVAL_NOTICE_CHANGE = contractChange(REMOVAL_NOTICE);

const mebibytes = (bytes: number): string => `${(bytes / 2 ** 20).toFixed(1)} MiB`;
// i18n-exempt: the home's log words, which only a developer reads
const DEVICE_WORDS = { mac: "a Mac", work: "a work computer", view: "a view device" } as const;

/** When the home cuts a device's connection, how the device hears it, and the log's words for it. */
export function connectionCuts({
  devices,
  pacing,
  maxBufferedBytes,
  removalGraceMs,
  onProblem,
}: {
  devices: Pick<ConnectionOptions["devices"], "heardRemoval">;
  pacing: { readonly aheadBytes: number };
  maxBufferedBytes: number;
  removalGraceMs: number;
  onProblem: (text: string) => void;
}) {
  /**
   * More than `maxBufferedBytes` waits to reach it, here and in the socket. The
   * one order in the outbox counts for at most the half pacing leaves it: it may
   * be a whole frame, past the limit, as the personal set is. Answers to its own
   * requests waiting here count for nothing: a cut only has it ask them again,
   * so a view that reads everything again on each reconnect, as a window on a
   * long record does, would be cut over and over. Pushes, live frames and
   * orders still count, and the heartbeat still cuts a device that goes silent.
   */
  function behind(client: Client): boolean {
    const order = client.out.waitingOrder;
    const room = Math.min(order, maxBufferedBytes - pacing.aheadBytes);
    const answers = client.out.waitingAnswers;
    return (
      client.ws.bufferedAmount + client.out.waiting - answers - order + room > maxBufferedBytes
    );
  }

  /** Who a cut's words name: the local door's client, or a connection's role and the device's kind. */
  function whoIs(client: Client): string {
    // i18n-exempt: the home's log words, which only a developer reads
    return client.local
      ? "a local client"
      : `${client.role ? `a ${client.role}` : "an unwelcomed"} connection from ${DEVICE_WORDS[client.device.kind]}`;
  }

  /** What waited for a client cut as behind, so the home's log names what filled it. */
  function behindWords(client: Client): string {
    const by = client.out.waitingByKind();
    const parts = Object.entries(by)
      .filter(([, bytes]) => bytes > 0)
      .map(([kind, bytes]) => `${kind} ${mebibytes(bytes)}`);
    // i18n-exempt: the home's log line, which only a developer reads
    return `${mebibytes(client.ws.bufferedAmount)} in its socket and ${mebibytes(client.out.waiting)} in its outbox (${parts.join(", ") || "nothing"}), past ${mebibytes(maxBufferedBytes)}`;
  }

  function cut(client: Client, code: number, reason: string) {
    if (client.closing) return;
    // i18n-exempt: the home's log line, which only a developer reads
    if (code === CONNECTION_CLOSE.behind)
      onProblem(`cut ${whoIs(client)} as behind: ${behindWords(client)}`);
    client.closing = true;
    // The work run is what removes what Infinitary set up on a computer, so
    // only its hearing ends the wait for its next dial.
    const heard =
      code === CONNECTION_CLOSE.unpaired && client.role === "work"
        ? () => devices.heardRemoval?.(client.device.id)
        : undefined;
    const notice = controlOff.noticeFor(code, listsChange(client.changes, REMOVAL_NOTICE_CHANGE));
    if (notice && client.welcomed && client.ws.readyState === WebSocket.OPEN) {
      // A phone's socket loses a close that arrives while its own send is
      // still going, as a read answering the frame before it, and then hears
      // a lost connection; a frame ahead of the close it always reads. So it
      // is told first, and the close waits for it to close itself.
      client.out.last(JSON.stringify({ t: notice }));
      // A computer's link closes with no code on reading the frame, often
      // before it answers for it; its other closes name a code.
      if (heard)
        client.ws.once(
          "close",
          (closed: number) => (closed === 1005 || closed === code) && heard(),
        );
      client.out.whenAnswered((answered) => {
        if (!answered) return;
        heard?.();
        const late = setTimeout(() => client.ws.close(code, reason), removalGraceMs);
        late.unref();
        client.ws.once("close", () => clearTimeout(late));
      });
      return;
    }
    // A close frame echoed back is heard; a lost one closes as 1006.
    if (heard) client.ws.once("close", (echoed: number) => echoed === code && heard());
    client.ws.close(code, reason);
  }

  return { behind, cut, whoIs };
}
