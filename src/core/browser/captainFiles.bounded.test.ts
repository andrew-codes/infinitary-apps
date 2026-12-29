import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WINDOW_ANSWER_WAIT_MS, windowAskSchema } from "@shared/windowAsks";
import { expect, it, vi } from "vitest";
import { heldAsks } from "../connection/heldAsks";
import { pickerAt, ViewWindows } from "../viewWindows";
import { attachPick } from "./captainFiles";

// A held page gets exactly the chosen files or none (docs/task-browser.md, A page that asks for a file).
const pdf = readFileSync(join(__dirname, "../../../tests/fixtures/pdf/boiler-service-report.pdf"));
it("never attaches a short, changed or abandoned pick, including a partial second file", async () => {
  for (const count of [1, 2])
    for (const multiple of [false, true])
      for (const broken of ["none", "short", "gap", "rename", "other pick", "cancel", "return"]) {
        const id = randomUUID();
        const pieces = Array.from({ length: count }, (_, index) =>
          [0, 1].map((part) => {
            const half = Math.ceil(pdf.length / 2);
            const offset = part * half;
            return {
              id,
              offset,
              size: pdf.length,
              name: `service-${index}.pdf`,
              data: pdf.subarray(offset, offset + half).toString("base64"),
              last: index === count - 1 && part === 1,
            };
          }),
        ).flat();
        const attached: Buffer[][] = [];
        let live = true;
        const cleanup: (() => void)[] = [];
        await attachPick(
          async (_device, request) => {
            if (request.kind === "release") return null;
            const piece = pieces.shift();
            if (!piece || pieces.length) return piece;
            switch (broken) {
              case "short":
                return { ...piece, data: piece.data.slice(4) };
              case "gap":
                return { ...piece, offset: piece.offset + 1 };
              case "rename":
                return { ...piece, name: "other.pdf" };
              case "other pick":
                return { ...piece, id: randomUUID() };
              case "cancel":
                return null;
              case "return":
                live = false;
                break;
            }
            return piece;
          },
          "studio",
          multiple,
          () => live,
          async (paths) => {
            attached.push(paths.map((path) => readFileSync(path)));
          },
          (remove) => cleanup.push(remove),
        );
        for (const remove of cleanup) remove();
        const sent = broken === "none" && (count === 1 || multiple);
        expect(attached).toEqual(sent ? [count === 1 ? [pdf] : [pdf, pdf]] : []);
      }
});

// docs/view.md: choosing a file can outlast a settings read. Both ends must still accept the same reply.
it("keeps the picker’s answer with its connection while the person finds the file", async () => {
  const studio = {
    device: { id: "studio" },
    welcomed: true,
    closing: false,
    role: "view",
    changes: ["prompts-reach-you"],
  };
  const connection = heldAsks<typeof studio>();
  let id = "";
  const windows = new ViewWindows({
    liveToView: (device, channel, payload, change) => {
      id = windowAskSchema.parse(payload).id;
      return connection.sendTo([studio], [device, channel, payload, change, true]).length === 1;
    },
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const pending = pickerAt(windows)("studio", { kind: "choose", multiple: false });
    vi.advanceTimersByTime(WINDOW_ANSWER_WAIT_MS);
    const answer = { ok: true, result: null };
    expect(connection.stray("inf:view:answer", [id, answer], { ...studio })).toBe(true);
    expect(connection.stray("inf:view:answer", [id, answer], studio)).toBe(false);
    windows.answered(id, answer, { kind: "captain", view: "studio" });
    await expect(pending).resolves.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
