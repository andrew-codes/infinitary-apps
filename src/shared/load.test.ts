import { describe, expect, it } from "vitest";
import { HERE } from "./deviceNames.ts";
import { inLanguage } from "./i18n/current.ts";
import { type LoadRun, loadRunUnavailableWords, loadRunWords } from "./load.ts";

const GIB = 1024 ** 3;
const base = { id: "6f1c2b7e-1f0a-4c55-9d3e-2b8a4f6c9e10", taskId: "A" } as const;
const running: LoadRun = {
  ...base,
  demand: { cpu: 3, memoryBytes: 4 * GIB },
  state: "running",
  ahead: 0,
};
const inLine: LoadRun = {
  ...base,
  demand: { cpu: 1, memoryBytes: 1.5 * GIB },
  state: "waiting",
  ahead: 2,
  reason: "line",
  ageMs: 5 * 60_000,
};
const words = (tag: string) =>
  inLanguage(tag, () => [
    loadRunWords(running, "Mac mini"),
    loadRunWords(inLine, "Mac mini"),
    loadRunWords({ ...inLine, ahead: 0, reason: "pressure" }, "Mac mini"),
    loadRunWords({ ...inLine, ahead: 0, reason: "unavailable", ageMs: undefined }, "Mac mini"),
  ]);
const name = "\u2068Mac mini\u2069";

// Intent (INF-17794): the value under a task record's Run label "reads whole in the
// window's language from the catalog".
describe("a task record's Run value", () => {
  it("reads as before in English, with the computer's name isolated", () => {
    expect(words("en")).toEqual([
      `Running on ${name} · 3 processors · 4.00 GB declared`,
      `Waiting in line to run on ${name} · waited 5 minutes · 2 ahead · 1 processor · 1.50 GB declared`,
      `Waiting in line to run on ${name} · waited 5 minutes · memory pressure · 1 processor · 1.50 GB declared`,
      `Waiting in line to run on ${name} · readings unavailable · 1 processor · 1.50 GB declared`,
    ]);
  });

  // INF-19640's approved plan: "The line's words say why the run goes ahead."
  it("says a run goes ahead for an approved change's rebuild in place of its task's priority", () => {
    const rebuild = (tag: string) =>
      inLanguage(tag, () => loadRunWords({ ...inLine, priority: 3, rebuild: true }, "Mac mini"));
    expect(rebuild("en")).toBe(
      `Waiting in line to run on ${name} · goes ahead: rebuilds an approved change · waited 5 minutes · 2 ahead · 1 processor · 1.50 GB declared`,
    );
    expect(rebuild("de")).toContain(" · hat Vorrang: baut eine freigegebene Änderung neu · ");
  });

  it("reads whole in German, Russian and Arabic, with the language's decimals and plurals", () => {
    expect(words("de")).toEqual([
      `Läuft auf ${name} · 3 Prozessoren · 4,00 GB angegeben`,
      `Wartet in der Warteschlange für ${name} · wartet seit 5 Minuten · 2 davor · 1 Prozessor · 1,50 GB angegeben`,
      `Wartet in der Warteschlange für ${name} · wartet seit 5 Minuten · Arbeitsspeicher knapp · 1 Prozessor · 1,50 GB angegeben`,
      `Wartet in der Warteschlange für ${name} · keine Messwerte verfügbar · 1 Prozessor · 1,50 GB angegeben`,
    ]);
    expect(words("ru")).toEqual([
      `Выполняется на компьютере ${name} · 3 процессора · заявлено 4,00 ГБ`,
      `В очереди на запуск на компьютере ${name} · ожидание: 5 минут · впереди: 2 · 1 процессор · заявлено 1,50 ГБ`,
      `В очереди на запуск на компьютере ${name} · ожидание: 5 минут · нехватка памяти · 1 процессор · заявлено 1,50 ГБ`,
      `В очереди на запуск на компьютере ${name} · показания недоступны · 1 процессор · заявлено 1,50 ГБ`,
    ]);
    const [arRunning, arInLine] = words("ar");
    expect(arRunning?.startsWith(`يعمل على ${name} · `)).toBe(true);
    expect(arInLine?.startsWith(`بانتظار الدور للتشغيل على ${name} · `)).toBe(true);
    expect(words("ar").join(" ")).not.toMatch(/[A-Za-z]{3,}(?![^\u2068]*\u2069)/);
  });

  it("words the home before its name is known as this computer in the language spoken", () => {
    const here = (tag: string) =>
      inLanguage(tag, () => [
        loadRunWords(running, HERE.this),
        loadRunWords({ ...running, processesLeft: 2 }, HERE.this),
        loadRunWords(inLine, HERE.this),
        loadRunUnavailableWords(HERE.this),
      ]);
    expect(here("en")).toEqual([
      "Running on this computer · 3 processors · 4.00 GB declared",
      "Program ended on this computer · 2 processes left · 3 processors · 4.00 GB declared",
      "Waiting in line to run on this computer · waited 5 minutes · 2 ahead · 1 processor · 1.50 GB declared",
      "Run status unavailable on this computer",
    ]);
    expect(here("ru")).toEqual([
      "Выполняется на этом компьютере · 3 процессора · заявлено 4,00 ГБ",
      "Программа завершилась на этом компьютере · осталось 2 процесса · 3 процессора · заявлено 4,00 ГБ",
      "В очереди на запуск на этом компьютере · ожидание: 5 минут · впереди: 2 · 1 процессор · заявлено 1,50 ГБ",
      "Состояние запуска недоступно на этом компьютере",
    ]);
    expect(inLanguage("de", () => loadRunUnavailableWords("Mac mini"))).toBe(
      `Laufstatus auf ${name} nicht verfügbar`,
    );
  });
});
