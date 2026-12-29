import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import {
  AXI_BIN,
  answering,
  DECLARED,
  type LoadRunProcess,
  startLoadRun,
} from "../../../tests/helpers/loadWrapperAnswers";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AXI_ADDRESS_ENV, AxiChannel, type TaskShell } from "../axi/channel";
import { forkChildProcess } from "../sql/forkChildProcess";
import { LoadLine, type LoadReceipt } from "./loadLine";

// INF-17304: 13 of one task's 15 waiting runs ended, one after 79 minutes in line, each the first
// time curl could not reach the app (exits 7, 55 and 56) while the app went on answering others.
// Intent, its goal: a run waiting in line keeps waiting through a brief loss of its connection,
// and ends only when its task's key is refused or the app stays away.
// INF-17308's goal, for a run that started: its launch receipt asks again after such a loss, so
// its declared processors stop counting against the line once its real use is measured.
vi.setConfig({ testTimeout: 40_000 });

const undo: (() => void)[] = [];
let entry: string;
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
});

// The ordinary-use Mac reading recorded by SCR-380 (loadLine.integration.test.ts).
const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0.77 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
  },
};

/** The way between the launcher and the app's port, which the test closes and opens again. */
async function road(to: string): Promise<{ address: string; cut: () => void; mend: () => void }> {
  const server: Server = createServer((asked, answer) => {
    const onward = request(
      `http://${to}${asked.url}`,
      { method: asked.method, headers: { ...asked.headers, host: to } },
      (reply) => {
        answer.writeHead(reply.statusCode ?? 0, reply.headers);
        reply.pipe(answer);
      },
    );
    onward.on("error", () => answer.destroy());
    answer.on("close", () => onward.destroy());
    asked.pipe(onward);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const cut = () => {
    server.close();
    server.closeAllConnections();
  };
  undo.push(cut);
  return { address: `127.0.0.1:${port}`, cut, mend: () => server.listen(port, "127.0.0.1") };
}

/**
 * Fixture: real wrappers, launcher, curl, task channel and line, with only the way to the app's
 * port between them the test's own; closing it cuts the held claim and refuses the next ones.
 * Failure: a cut ends the run, loses its place, starts its program before the app says so, or a
 * run whose key went while it was cut off waits on.
 */
it("keeps a waiting run through a lost connection, and ends one whose key went meanwhile", async () => {
  const dir = scratchDir("load-lost-");
  const line = new LoadLine({ stateFile: join(dir, "load.json"), now: () => 0 });
  undo.push(() => line.dispose());
  line.observe({ ...reading, memory: { ...reading.memory, memoryPressure: "warning" } }, null);
  const channel = await AxiChannel.open({
    spawner: forkChildProcess(entry),
    binDir: AXI_BIN,
    version: "9.9.9-test",
    keysDir: join(dir, "keys"),
  });
  undo.push(() => channel.close());
  const way = await road(channel.address);
  const start = (task: string): LoadRunProcess => {
    const shell: TaskShell = channel.grant(task, { load: line.forTask(task) });
    return startLoadRun(
      join(AXI_BIN, "infinitary-load-axi"),
      [...DECLARED, process.execPath, "-e", `console.log("${task} ran")`],
      { ...shell.env, [AXI_ADDRESS_ENV]: way.address },
    );
  };
  const kept = start("kept");
  await expect.poll(kept.errors).toContain("reason: pressure");
  const closed = start("closed");
  await expect.poll(closed.errors).toContain("reason: pressure");
  const place = line.snapshot().runs.find((held) => held.taskId === "kept")?.id;

  way.cut();
  await expect.poll(kept.errors, { timeout: 10_000 }).toContain("lost its connection");
  await expect.poll(closed.errors, { timeout: 10_000 }).toContain("lost its connection");
  channel.revoke("closed");
  expect(await closed.ended).toBe(1);
  expect(closed.output()).toBe("");
  // Room comes while the run cannot hear of it: only the app's own answer may start it.
  line.observe(reading, null);
  expect(kept.output()).toBe("");
  expect(line.snapshot().runs.find((held) => held.taskId === "kept")?.id).toBe(place);

  way.mend();
  expect(await kept.ended).toBe(0);
  expect(kept.output()).toBe("kept ran\n");
  expect(kept.errors().match(/lost its connection/g)).toHaveLength(1);
  console.info(
    "Lost connection proof",
    JSON.stringify({ kept: kept.errors(), closed: closed.errors() }),
  );
});

/**
 * Fixture: as above, with the way closed as a started run's first receipt arrives, so the line
 * never saves that receipt and the next ones are refused. The later run asks past the closed way.
 * Failure: one lost receipt ends the asking, so the line counts the run's declared processors
 * until it ends and the later run never starts; or a program that ends meanwhile is held open.
 */
it("ends a started run's processor charge although its first receipt was lost", async () => {
  const dir = scratchDir("load-lost-receipt-");
  let now = 0;
  const line = new LoadLine({ stateFile: join(dir, "load.json"), now: () => now });
  undo.push(() => line.dispose());
  line.observe(reading, null);
  const channel = await AxiChannel.open({
    spawner: forkChildProcess(entry),
    binDir: AXI_BIN,
    version: "9.9.9-test",
    keysDir: join(dir, "keys"),
  });
  undo.push(() => channel.close());
  const way = await road(channel.address);
  const receipts: Record<string, LoadReceipt[]> = { short: [], kept: [], later: [] };
  const start = (task: string, processors: string, address: string): LoadRunProcess => {
    const load = line.forTask(task);
    const shell = channel.grant(task, {
      load: {
        ...load,
        receipt: async (input, permitted) => {
          receipts[task]?.push(input);
          if (address === way.address && receipts[task]?.length === 1) way.cut();
          else await load.receipt(input, permitted);
        },
      },
    });
    const program = `console.log("${task} ran"); setInterval(() => { if (require("node:fs").existsSync(process.argv[1])) process.exit(7) }, 50)`;
    return startLoadRun(
      join(AXI_BIN, "infinitary-load-axi"),
      ["run", "--processors", processors, "--memory-mib", "256", "--"].concat([
        process.execPath,
        "-e",
        program,
        join(dir, `end-${task}`),
      ]),
      { ...shell.env, [AXI_ADDRESS_ENV]: address },
    );
  };
  const end = (task: string) => writeFileSync(join(dir, `end-${task}`), "");
  undo.push(() => ["short", "kept", "later"].forEach(end));
  /** A reading whose whole interval begins after everything so far. */
  let sequence = 1;
  const measure = () => {
    const from = now + 1;
    now += 251;
    sequence += 1;
    const window = { epoch: reading.epoch, start: from, end: now };
    line.observe({ ...reading, sequence }, null, now, undefined, window);
  };

  // A program that ends while its receipt cannot get through ends its run with its own status.
  const short = start("short", "1", way.address);
  await expect.poll(() => receipts.short?.length, { timeout: 10_000 }).toBe(1);
  await expect.poll(short.output).toBe("short ran\n");
  end("short");
  expect(await short.ended).toBe(7);
  await expect.poll(() => line.snapshot().runs, { timeout: 10_000 }).toEqual([]);
  way.mend();

  const kept = start("kept", "8", way.address);
  await expect.poll(() => receipts.kept?.length, { timeout: 10_000 }).toBe(1);
  const later = start("later", "4", channel.address);
  await expect.poll(() => line.snapshot().runs[1]?.state, { timeout: 10_000 }).toBe("waiting");
  // Without its receipt, no measured interval ends the charge.
  measure();
  expect(line.snapshot().runs[1]?.state).toBe("waiting");

  way.mend();
  await expect.poll(() => receipts.kept?.length, { timeout: 10_000 }).toBe(2);
  expect(receipts.kept?.[1]).toEqual(receipts.kept?.[0]);
  const saved = () => JSON.parse(readFileSync(join(dir, "load.json"), "utf8"))[0]?.launch;
  await expect.poll(saved).toBeTruthy();
  measure();
  await expect.poll(later.output, { timeout: 10_000 }).toBe("later ran\n");
  expect(kept.output()).toBe("kept ran\n");
  console.info("Lost receipt proof", JSON.stringify({ receipts, line: line.snapshot() }));
  end("kept");
  end("later");
  expect(await kept.ended).toBe(7);
  expect(await later.ended).toBe(7);
});

describe("a waiting run's claims, in every order of answers", () => {
  // Formal verification, bounded: a run in line starts its program once and only on an answer
  // that says so, ends when its key is refused, and ends for nothing short of that but an app
  // that stays away, whatever waits, lost connections and timeouts come before.
  it("starts only on a start and ends only on a refused key, after up to four other answers", async () => {
    const ask = answering();
    const orders = [""];
    for (const order of orders)
      if (order.length < 4) orders.push(...["W", "L", "T"].map((answer) => order + answer));
    // The first claim is answered, or times out while the app may still finish it: either way
    // the run can hold a place.
    const cases = ["W", "T"].flatMap((first) =>
      orders.flatMap((order) => [`${first}${order}R`, `${first}${order}K`]),
    );
    expect(cases).toHaveLength(2 * 2 * (1 + 3 + 9 + 27 + 81));
    const wrong: unknown[] = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let mine = next++; mine < cases.length; mine = next++) {
          const answers = cases[mine] ?? "";
          const { code, ran, unasked } = await ask(answers);
          const starts = answers.endsWith("R");
          if (code !== (starts ? 0 : 1) || ran !== (starts ? "ran\n" : "") || unasked !== "")
            wrong.push({ answers, code, ran, unasked });
        }
      }),
    );
    expect(wrong).toEqual([]);
  });

  // The limit is 150 lost claims in a row, about five minutes at the two-second cadence.
  it("ends once the app stays away for 150 claims in a row, and counts afresh after any answer", async () => {
    const ask = answering();
    const away = "L".repeat(149);
    const [back, answered, timed, gone, never] = await Promise.all(
      [`W${away}R`, `W${away}W${away}R`, `W${away}T${away}R`, `W${away}LR`, "LR"].map(ask),
    );
    for (const run of [back, answered, timed]) expect(run).toMatchObject({ code: 0, ran: "ran\n" });
    expect(gone).toMatchObject({ code: 1, ran: "", unasked: "R" });
    expect(gone?.errors).toContain("its program never started");
    // A run that loses its very first claim has waited for nothing yet, so it says so at once.
    expect(never).toMatchObject({ code: 1, ran: "", unasked: "R" });
  });
});

describe("a started run's receipt, in every order of answers", () => {
  // Formal verification, bounded: while its program lives, a started run asks with the same
  // receipt until the app saves it or refuses its key, whatever lost connections, timeouts and
  // stopped answers come before. Each case holds one answer more than the asking may take.
  it("asks until the launch is saved or its key is refused, after up to four other answers", async () => {
    const ask = answering("receipt");
    const orders = [""];
    for (const order of orders)
      if (order.length < 4) orders.push(...["L", "T", "U"].map((answer) => order + answer));
    const cases = orders.flatMap((order) => [`${order}S`, `${order}K`]);
    expect(cases).toHaveLength(2 * (1 + 3 + 9 + 27 + 81));
    const wrong: unknown[] = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let mine = next++; mine < cases.length; mine = next++) {
          const answers = cases[mine] ?? "";
          const { unasked, asked } = await ask(`${answers}S`);
          if (unasked !== "S" || asked.length !== answers.length || new Set(asked).size !== 1)
            wrong.push({ answers, unasked, asked });
        }
      }),
    );
    expect(wrong).toEqual([]);
  });

  // The same limit as a waiting run's claims: 150 lost requests in a row.
  it("stops once the app stays away for 150 receipts in a row, and counts afresh after a timeout", async () => {
    const ask = answering("receipt");
    const away = "L".repeat(149);
    const [back, timed, gone] = await Promise.all(
      [`${away}SS`, `${away}T${away}SS`, `${away}LS`].map(ask),
    );
    for (const run of [back, timed, gone]) expect(run?.unasked).toBe("S");
    expect([back, timed, gone].map((run) => run?.asked.length)).toEqual([150, 300, 150]);
  });
});
