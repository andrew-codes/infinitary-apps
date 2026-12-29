import type { InvokeChannel } from "@shared/ipc";
import { afterEach, expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import { follow, home as linkedHome, stopHomeLinks } from "../../../tests/helpers/homeLinkHarness";
import type { CoreDispatch } from "../dispatcher";
import { keepAnswerNotes } from "./answerNote";

/**
 * INF-17473: a crash file "names the channel of the answer being made"
 * (docs/crash-file.md). Read through the real connection: each answer notes,
 * as it is written, which channel the crash file would name at that moment.
 */

const notes: (string | null)[] = [];
let now: string | null = null;
const keep = () =>
  keepAnswerNotes((channel) => {
    now = channel;
    notes.push(channel);
  });

afterEach(async () => {
  keepAnswerNotes(() => {});
  notes.length = 0;
  now = null;
  await stopHomeLinks();
});

/** An answer that keeps which channel was noted as its text was written. */
const watched = (value: object, written: (string | null)[]) => ({
  toJSON: () => {
    written.push(now);
    return value;
  },
});

it("names the answer to a device while its text is made, and nothing after", async () => {
  const written: (string | null)[] = [];
  const at = await home({
    dispatch: (async () => watched({ busy: false }, written)) as CoreDispatch,
  });
  const client = await connectClient(await at.join());
  keep();
  await client.invoke("inf:conversation:state", []);
  expect(new Set(written)).toEqual(new Set(["inf:conversation:state"]));
  expect(now).toBeNull();
});

it("names the answer a computer that runs work gives its home, and nothing after", async () => {
  const written: (string | null)[] = [];
  const at = await linkedHome();
  const grant = await at.joinWork();
  const { link, states, until } = follow(grant, {
    onInvoke: async () => watched({ tasksDir: "/w/tasks", tasks: [] }, written),
  });
  link.start();
  await until(() => states.at(-1)?.contact === "in-reach");
  keep();
  await at.connection().ask(grant.deviceId, "inf:session:roster", []);
  expect(new Set(written)).toEqual(new Set(["inf:session:roster"]));
  expect(now).toBeNull();
});

it("never notes a channel the device made up, whose words a crash file would hold", async () => {
  const at = await home();
  const client = await connectClient(await at.join());
  keep();
  await expect(client.invoke("inf:my-diary-entry" as InvokeChannel, [])).rejects.toThrow(
    "not a request",
  );
  expect(notes).toEqual([]);
});
