import { HOME_ARRIVE_ORDER } from "@shared/homeMove";
import { IncomingHomeMove } from "../../src/core/homeMove/arriving";

/**
 * Entry a move's tests bundle and run as the destination's app, so a test
 * can end it as a crash does: it takes one arrive, or one takeover, from its
 * argument and never starts a first mate.
 */
export type ArriveRun = {
  folders: { homeData: string; arrivingDir: string; homeDir: string };
  order: { move: string; homeNumber: number; manifestSha256: string };
  takeOver: boolean;
};

const { folders, order, takeOver }: ArriveRun = JSON.parse(process.argv[2] as string);
const incoming = new IncomingHomeMove({
  ...folders,
  claudeDir: null,
  appVersion: null,
  addresses: () => ["192.168.1.30:47213"],
  reach: { answer: async () => ({ addresses: [] }), close: () => {} },
  background: true,
  startHome: async () => false,
  log: (line) => console.error(line),
});
(takeOver ? incoming.takeOver(order) : incoming.answer(HOME_ARRIVE_ORDER, [order])).then(
  () => process.exit(0),
  (error: Error) => {
    console.error(error.stack);
    process.exit(1);
  },
);
