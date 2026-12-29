import { PLACE_SAID } from "@shared/deviceNames";
import { inLanguage } from "@shared/i18n/current";
import { type Said, said, wordSaid } from "@shared/i18n/said";
import { directionQuote } from "@shared/placement";
import type { WorkHours } from "@shared/workHours";
import { describe, expect, it } from "vitest";
import { type ComputerSaid, hoursMoveAskedLine, hoursMovedLine } from "./hoursEnd";
import { hoursHost, hoursTask, MACBOOK, MINI } from "./hoursEndTestKit";
import { waitMoveLine } from "./waitingMoves";

/**
 * INF-17148: the Czech lines for a task moved, paused or resumed by hours,
 * or moved because its heavy run waited, read correctly when the computer is the one being used. The catalog gives
 * Czech one form of this computer, "tento počítač", so a line may name it
 * only where that form is right, never after "z počítače" or "na počítači".
 * Records an earlier version saved still show the lines about a direction's
 * hours, so those are worded from the facts such a record holds.
 */
const DIRECTION = "Run ledger work on this computer only between 2 and 8 AM.";
/** As an earlier version saved it: `directionQuote` dropped the closing period. */
const SAVED_DIRECTION = directionQuote(DIRECTION);
const inCzech = (facts: readonly Said[]) =>
  inLanguage("cs", () => facts.map((fact) => wordSaid(fact)));

// Wednesday Dec 16 2026, 9:00 AM in Los Angeles.
const START = Date.UTC(2026, 11, 16, 17, 0);
const QUARTER = 15 * 60_000;
/** Open from 9:15 AM, one look after the sweep's first. */
const FROM_NEXT_LOOK: WorkHours = {
  zone: "America/Los_Angeles",
  windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: 9 * 60 + 15, to: 17 * 60 }],
};

/** What Activity says as a task here pauses with nowhere to go, then goes on a quarter hour later. */
async function pausedThenResumed(): Promise<Said[]> {
  let now = START;
  const { sweep, seen } = hoursHost({
    tasks: [hoursTask("t-ledger", "Fix the ledger export's rounding", MACBOOK.computerId)],
    facts: () => ({ automatic: true, kept: false, movable: true, safePause: true }),
    now: () => now,
    takes: async () => false,
    hoursOf: (computerId) => (computerId === MACBOOK.computerId ? FROM_NEXT_LOOK : undefined),
  });
  await sweep.sweep();
  now += QUARTER;
  await sweep.sweep();
  return seen.flatMap((event) =>
    (event.kind === "pause" || event.kind === "resume") && event.said ? [event.said] : [],
  );
}

describe("the hours lines in Czech, on the computer they speak of", () => {
  it("says a move off this computer, and one onto it", () => {
    const off = { from: PLACE_SAID.this, to: MINI.name };
    const asked = [
      said("placeHoursMoveAsked", { ...off, direction: SAVED_DIRECTION }),
      said("placeHoursMoveAskedPlain", off),
      hoursMoveAskedLine(off.from, off.to).said,
    ];
    const moved = [{ direction: DIRECTION }, {}, { workHours: true as const }].map(
      (why) => hoursMovedLine(why, off.from, off.to).said,
    );
    expect(inCzech([...asked, ...moved])).toEqual([
      "Na konci svého kola opustí tento počítač a přesune se na Kun's Mac mini, jak říká vaše trvalá zásada: „Run ledger work on this computer only between 2 and 8 AM“.",
      "Na konci svého kola opustí tento počítač a přesune se na Kun's Mac mini: vaše trvalé zásady teď už tento počítač nepovolují.",
      "Na konci svého kola opustí tento počítač a přesune se na Kun's Mac mini: doba, kdy tento počítač přijímá práci, kterou mu aplikace posílá, skončila.",
      "Opustil tento počítač a přesunul se na Kun's Mac mini, jak říká vaše trvalá zásada: „Run ledger work on this computer only between 2 and 8 AM“.",
      "Opustil tento počítač a přesunul se na Kun's Mac mini: vaše trvalé zásady teď už tento počítač nepovolují.",
      "Opustil tento počítač a přesunul se na Kun's Mac mini: doba, kdy tento počítač přijímá práci, kterou mu aplikace posílá, skončila.",
    ]);
    expect(inCzech([hoursMovedLine({}, MINI.name, PLACE_SAID.this).said])).toEqual([
      "Opustil Kun's Mac mini a přesunul se na tento počítač: vaše trvalé zásady teď už Kun's Mac mini nepovolují.",
    ]);
  });

  it("says a move for a wait off this computer, and one onto it", () => {
    const lines = (from: ComputerSaid, to: ComputerSaid) =>
      inCzech([waitMoveLine(31, from, to, "asked").said, waitMoveLine(31, from, to, "moved").said]);
    expect(lines(PLACE_SAID.this, MINI.name)).toEqual([
      "Na konci svého kola opustí tento počítač a přesune se na Kun's Mac mini: tento počítač drží jeho náročný běh ve frontě už 31 min.",
      "Opustil tento počítač a přesunul se na Kun's Mac mini: tento počítač držel jeho náročný běh ve frontě 31 min.",
    ]);
    expect(lines(MINI.name, PLACE_SAID.this)).toEqual([
      "Na konci svého kola opustí Kun's Mac mini a přesune se na tento počítač: Kun's Mac mini drží jeho náročný běh ve frontě už 31 min.",
      "Opustil Kun's Mac mini a přesunul se na tento počítač: Kun's Mac mini držel jeho náročný běh ve frontě 31 min.",
    ]);
  });

  it("says a pause here, then that the task goes on here", async () => {
    const computer = PLACE_SAID.this;
    const resumed = said("placeHoursResumed", { computer });
    expect(
      inCzech([said("placeHoursPaused", { computer, direction: SAVED_DIRECTION }), resumed]),
    ).toEqual([
      "Pozastaven – drží ho tento počítač, dokud vaše trvalá zásada nedovolí, aby ho převzal některý počítač: „Run ledger work on this computer only between 2 and 8 AM“. Zprávy pro něj čekají.",
      "V úkolu pokračuje tento počítač: vaše trvalé zásady mu to znovu povolují.",
    ]);
    expect(inCzech([said("placeHoursPausedPlain", { computer }), resumed])).toEqual([
      "Pozastaven – drží ho tento počítač, dokud vaše trvalé zásady nedovolí, aby ho převzal některý počítač. Zprávy pro něj čekají.",
      "V úkolu pokračuje tento počítač: vaše trvalé zásady mu to znovu povolují.",
    ]);
    expect(inCzech(await pausedThenResumed())).toEqual([
      "Pozastaven – drží ho tento počítač, dokud některému počítači nezačne doba, kdy přijímá práci, kterou mu aplikace posílá. Zprávy pro něj čekají.",
      "V úkolu pokračuje tento počítač: znovu začala doba, kdy přijímá práci, kterou mu aplikace posílá.",
    ]);
  });
});

/**
 * Polish, Russian and Portuguese fill the blank with one form of this
 * computer too, so their lines stand it as the subject or object.
 */
const ELSEWHERE: Record<
  "pl" | "ru" | "pt-BR",
  {
    moves: string[];
    onto: string;
    paused: string[];
    resumed: string[];
  }
> = {
  pl: {
    moves: [
      "Na koniec swojej tury opuści ten komputer i przeniesie się na Kun's Mac mini, jak mówi twoja stała wytyczna: „Run ledger work on this computer only between 2 and 8 AM”.",
      "Na koniec swojej tury opuści ten komputer i przeniesie się na Kun's Mac mini: twoje stałe wytyczne nie pozwalają teraz na ten komputer.",
      "Na koniec swojej tury opuści ten komputer i przeniesie się na Kun's Mac mini: skończyły się godziny, w których ten komputer przyjmuje pracę, którą aplikacja mu wysyła.",
      "Zadanie opuściło ten komputer i przeniosło się na Kun's Mac mini, jak mówi twoja stała wytyczna: „Run ledger work on this computer only between 2 and 8 AM”.",
      "Zadanie opuściło ten komputer i przeniosło się na Kun's Mac mini: twoje stałe wytyczne nie pozwalają teraz na ten komputer.",
      "Zadanie opuściło ten komputer i przeniosło się na Kun's Mac mini: skończyły się godziny, w których ten komputer przyjmuje pracę, którą aplikacja mu wysyła.",
    ],
    onto: "Zadanie opuściło Kun's Mac mini i przeniosło się na ten komputer: twoje stałe wytyczne nie pozwalają teraz na Kun's Mac mini.",
    paused: [
      "Wstrzymano – trzyma je ten komputer, aż twoja stała wytyczna pozwoli komputerowi je przejąć: „Run ledger work on this computer only between 2 and 8 AM”. Wiadomości do niego czekają.",
      "Wstrzymano – trzyma je ten komputer, aż twoje stałe wytyczne pozwolą komputerowi je przejąć. Wiadomości do niego czekają.",
      "Wstrzymano – trzyma je ten komputer, aż zaczną się godziny, w których jakiś komputer przyjmuje pracę, którą aplikacja mu wysyła. Wiadomości do niego czekają.",
    ],
    resumed: [
      "Wznowiono – prowadzi je ten komputer: twoje stałe wytyczne znów na to pozwalają.",
      "Wznowiono – prowadzi je ten komputer: znów trwają jego godziny na pracę, którą aplikacja mu wysyła.",
    ],
  },
  ru: {
    moves: [
      "В конце своего хода покинет этот компьютер и перейдёт на Kun's Mac mini, как говорит ваше постоянное указание: «Run ledger work on this computer only between 2 and 8 AM».",
      "В конце своего хода покинет этот компьютер и перейдёт на Kun's Mac mini: ваши постоянные указания больше не разрешают этот компьютер сейчас.",
      "В конце своего хода покинет этот компьютер и перейдёт на Kun's Mac mini: часы, когда этот компьютер берёт работу, которую ему отправляет приложение, закончились.",
      "Покинула этот компьютер и перешла на Kun's Mac mini, как говорит ваше постоянное указание: «Run ledger work on this computer only between 2 and 8 AM».",
      "Покинула этот компьютер и перешла на Kun's Mac mini: ваши постоянные указания больше не разрешают этот компьютер сейчас.",
      "Покинула этот компьютер и перешла на Kun's Mac mini: часы, когда этот компьютер берёт работу, которую ему отправляет приложение, закончились.",
    ],
    onto: "Покинула Kun's Mac mini и перешла на этот компьютер: ваши постоянные указания больше не разрешают Kun's Mac mini сейчас.",
    paused: [
      "Приостановлена — её держит этот компьютер, пока ваше постоянное указание не позволит компьютеру взять её: «Run ledger work on this computer only between 2 and 8 AM». Сообщения ей ждут.",
      "Приостановлена — её держит этот компьютер, пока ваши постоянные указания не позволят компьютеру взять её. Сообщения ей ждут.",
      "Приостановлена — её держит этот компьютер, пока не начнутся часы, когда какой-либо компьютер берёт работу, которую ему отправляет приложение. Сообщения ей ждут.",
    ],
    resumed: [
      "Возобновлена — её ведёт этот компьютер: ваши постоянные указания снова это разрешают.",
      "Возобновлена — её ведёт этот компьютер: снова идут его часы для работы, которую ему отправляет приложение.",
    ],
  },
  "pt-BR": {
    moves: [
      "No fim do turno, deixa este computador e passa para Kun's Mac mini, como diz sua diretriz permanente: “Run ledger work on this computer only between 2 and 8 AM”.",
      "No fim do turno, deixa este computador e passa para Kun's Mac mini: suas diretrizes permanentes não permitem mais este computador agora.",
      "No fim do turno, deixa este computador e passa para Kun's Mac mini: o horário em que este computador aceita o trabalho que o app envia para ele acabou.",
      "Deixou este computador e passou para Kun's Mac mini, como diz sua diretriz permanente: “Run ledger work on this computer only between 2 and 8 AM”.",
      "Deixou este computador e passou para Kun's Mac mini: suas diretrizes permanentes não permitem mais este computador agora.",
      "Deixou este computador e passou para Kun's Mac mini: o horário em que este computador aceita o trabalho que o app envia para ele tinha acabado.",
    ],
    onto: "Deixou Kun's Mac mini e passou para este computador: suas diretrizes permanentes não permitem mais Kun's Mac mini agora.",
    paused: [
      "Pausada – este computador fica com ela até sua diretriz permanente deixar um computador assumir: “Run ledger work on this computer only between 2 and 8 AM”. As mensagens para ela aguardam.",
      "Pausada – este computador fica com ela até suas diretrizes permanentes deixarem um computador assumir. As mensagens para ela aguardam.",
      "Pausada – este computador fica com ela até abrir o horário de um computador para o trabalho que o app envia para ele. As mensagens para ela aguardam.",
    ],
    resumed: [
      "Retomada – este computador continua com ela: suas diretrizes permanentes voltam a permitir isso.",
      "Retomada – este computador continua com ela: o horário dele para o trabalho que o app envia para ele está aberto de novo.",
    ],
  },
};

describe.each(Object.entries(ELSEWHERE))(
  "the hours lines in %s, on the computer they speak of",
  (language, lines) => {
    const say = (facts: readonly Said[]) =>
      inLanguage(language as keyof typeof ELSEWHERE, () => facts.map((fact) => wordSaid(fact)));

    it("says a move off this computer, and one onto it", () => {
      const off = { from: PLACE_SAID.this, to: MINI.name };
      const asked = [
        said("placeHoursMoveAsked", { ...off, direction: SAVED_DIRECTION }),
        said("placeHoursMoveAskedPlain", off),
        hoursMoveAskedLine(off.from, off.to).said,
      ];
      const moved = [{ direction: DIRECTION }, {}, { workHours: true as const }].map(
        (why) => hoursMovedLine(why, off.from, off.to).said,
      );
      expect(say([...asked, ...moved])).toEqual(lines.moves);
      expect(say([hoursMovedLine({}, MINI.name, PLACE_SAID.this).said])).toEqual([lines.onto]);
    });

    it("says a pause here, then that the task goes on here", async () => {
      const computer = PLACE_SAID.this;
      expect(
        say([
          said("placeHoursPaused", { computer, direction: SAVED_DIRECTION }),
          said("placeHoursPausedPlain", { computer }),
        ]),
      ).toEqual(lines.paused.slice(0, 2));
      expect(say([said("placeHoursResumed", { computer })])).toEqual(lines.resumed.slice(0, 1));
      expect(say(await pausedThenResumed())).toEqual([lines.paused[2], lines.resumed[1]]);
    });
  },
);
