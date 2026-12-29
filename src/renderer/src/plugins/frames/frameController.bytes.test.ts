import type { HostMessage } from "@shared/plugins/bridge";
import { cardLibraryNames } from "@shared/plugins/frameBodyGuard";
import { describe, expect, it, vi } from "vitest";
import {
  ADDING_ENGINE,
  HARBOUR_LIBRARY,
  keptLibraryName,
} from "../../../../../tests/helpers/cardLibraryFixture";
import { ReadExecutor } from "../reads/executor";
import { FrameController } from "./frameController";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// INF-17658's plan, section 3: a card's script "reads the bytes through the bridge, as inf.data reads
// JSON", and "only names in the card's own body are answered".
describe("the bytes verb (a card's binary file)", () => {
  const engine = keptLibraryName("t1", ADDING_ENGINE, "bin");
  const other = keptLibraryName("t1", "another card's model", "bin");
  const library = keptLibraryName("t1", HARBOUR_LIBRARY, "js");
  const body = `<p>${other}</p><script src="app-frame://code/${library}"></script><script type="application/octet-stream" src="app-frame://binary/${engine}"></script>`;

  function bytesHarness(
    read = async (_: string) => Uint8Array.from(ADDING_ENGINE).buffer as ArrayBuffer,
    binary: ReadonlySet<string> | undefined = new Set(cardLibraryNames(body).binary),
  ) {
    const posted: HostMessage[] = [];
    const asked: string[] = [];
    const controller = new FrameController(
      {
        pluginId: "host",
        reads: [],
        actions: [],
        onAction: vi.fn(),
        ...(binary ? { binary } : {}),
      },
      "dark",
      {
        executor: new ReadExecutor({
          read: async (name: string) => ({ name }),
          onEvent: () => () => {},
          onPush: () => () => {},
        }),
        fetch: vi.fn(),
        bytes: (name) => {
          asked.push(name);
          return read(name);
        },
      },
      { post: (message) => posted.push(message) },
    );
    controller.receive({ fm: 2, type: "ready" });
    const ask = (id: number, src: string) =>
      controller.receive({ fm: 2, type: "request", id, verb: "bytes", src });
    return { ask, asked, responses: () => posted.filter((one) => one.type === "response") };
  }

  it("answers a binary file the body names with its bytes, and refuses one the read cannot hand over", async () => {
    const card = bytesHarness();
    card.ask(1, `app-frame://binary/${engine}`);
    await flush();
    expect(card.asked).toEqual([engine]);
    const [answer] = card.responses();
    expect(answer).toMatchObject({ id: 1, ok: true });
    expect(Buffer.from((answer as { result: ArrayBuffer }).result)).toEqual(ADDING_ENGINE);

    const gone = bytesHarness(async () => {
      throw new Error("No card library has that name.");
    });
    gone.ask(2, `app-frame://binary/${engine}`);
    await flush();
    expect(gone.responses()).toMatchObject([
      {
        id: 2,
        ok: false,
        error: { code: "data_failed", message: "No card library has that name." },
      },
    ]);
  });

  it("refuses a file the body only mentions, its library, a path, and a mount that names none, reading nothing", async () => {
    const card = bytesHarness();
    const addresses = [
      `app-frame://binary/${other}`,
      `app-frame://code/${library}`,
      `app-frame://binary/${library}`,
      engine,
      "shots/engine.wasm",
      `app-frame://binary/${engine}?again`,
    ];
    addresses.forEach((src, index) => {
      card.ask(index + 1, src);
    });
    const plain = bytesHarness(undefined, new Set());
    plain.ask(9, `app-frame://binary/${engine}`);
    await flush();
    expect([...card.asked, ...plain.asked]).toEqual([]);
    expect(card.responses()).toHaveLength(addresses.length);
    for (const response of [...card.responses(), ...plain.responses()])
      expect(response).toMatchObject({ ok: false, error: { code: "capability_not_granted" } });
    expect(plain.responses()).toHaveLength(1);
  });
});
