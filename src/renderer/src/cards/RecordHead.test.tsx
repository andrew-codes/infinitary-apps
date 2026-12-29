// The top of the task record's Info tab (INF-2261, the captain's pick:
// "Folded under the goal, closed, with their count in the fold's name").
// The filing, plan-skip and words cases moved here from the record's frame
// tests with the parts they read.
import type { TaskCostView } from "@shared/costLimit";
import { DELIVERY_BASIS_WORDS, deliveryFactsLabel } from "@shared/deliveryFacts";
import { inLanguage } from "@shared/i18n/current";
import { isPseudoLanguage } from "@shared/i18n/languages";
import { CATALOG_LANGUAGES } from "@shared/i18n/messages.generated";
import { said, saidLine } from "@shared/i18n/said";
import type { TaskDetail } from "@shared/tasks";
import { ElementType, parseDocument } from "htmlparser2";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RecordCost } from "./RecordCost";
import {
  RecordAttention,
  RecordDelivered,
  RecordGoal,
  RecordRelations,
  recordWordsFoldName,
} from "./RecordHead";

type Node = { type: string; data?: string; attribs?: Record<string, string>; children?: Node[] };

function find(html: string, attribute: string): Node | undefined {
  let found: Node | undefined;
  const walk = (node: Node) => {
    if (!found && node.type === ElementType.Tag && node.attribs?.[attribute] !== undefined)
      found = node;
    for (const child of node.children ?? []) walk(child);
  };
  walk(parseDocument(html) as unknown as Node);
  return found;
}
function textOf(node: Node | undefined): string {
  if (!node) return "";
  if (node.type === ElementType.Text) return node.data ?? "";
  return (node.children ?? []).map(textOf).join("");
}

const now = Date.now();
function task(patch: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: "test",
    key: "DEMO-42",
    projectId: "demo",
    parentId: null,
    kind: "work",
    title: "Fix search",
    goal: "Find tasks by key.",
    priority: 2,
    status: "active",
    activity: "running",
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: false },
    blockedBy: [],
    blocks: [],
    children: { total: 0, closed: 0 },
    assignee: null,
    model: null,
    tier: null,
    repo: null,
    delivery: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: now - 600_000,
    updatedAt: now,
    startedAt: now - 300_000,
    closedAt: null,
    intent: null,
    rigor: null,
    deliverable: null,
    basis: null,
    skippedPlanBecause: null,
    brief: "",
    outcome: null,
    modelLabel: null,
    cards: [],
    events: [],
    plan: null,
    activityLog: [],
    closing: null,
    problem: null,
    asks: [],
    ...patch,
  } as TaskDetail;
}
const ask = (id: string, text: string, at: number) => ({
  id,
  at,
  text,
  images: 0,
  attachedVia: null,
  turnState: "closed" as const,
});

const goal = (detail: TaskDetail, open = false) =>
  renderToStaticMarkup(<RecordGoal detail={detail} open={open} onToggle={() => {}} />);

describe("the goal and the fold under it", () => {
  it("shows the goal whole, the captain's words folded closed with their count in its name", () => {
    const words = '<script>alert("not HTML")</script>\nKeep this verbatim.';
    const detail = task({
      intent: { goal: "Ship", userWords: words } as TaskDetail["intent"],
      asks: [ask("first", words, now - 600_000), ask("later", "Later request", now - 300_000)],
    });
    const html = goal(detail);
    expect(textOf(find(html, "data-record-goal"))).toBe("Find tasks by key.");
    const fold = find(html, "data-record-section");
    expect(fold?.attribs?.["data-record-section"]).toBe("words");
    expect(fold?.attribs?.open).toBeUndefined();
    // The words that started it and one later ask: two messages.
    expect(textOf(find(html, "data-record-words-fold"))).toBe("Your 2 messages");
    // Task-authored strings are text, never HTML.
    expect(textOf(find(html, "data-record-words"))).toBe(words);
    expect(html).not.toContain("<script>");
    expect(textOf(find(html, "data-record-asks"))).toContain("Later request");
    expect(find(goal(detail, true), "data-record-section")?.attribs?.open).toBe("");
  });

  it("keeps a filing's reason in the fold once it is no longer charted, its verdict until it closes", () => {
    const filing = {
      why: "it failed twice while I ran the suite",
      originKey: "FI3-1",
      verdict: null,
    };
    const live = goal(task({ filing: { ...filing, verdict: "still real on main" } }));
    expect(textOf(find(live, "data-record-words-fold"))).toBe("Why it was filed");
    expect(textOf(find(live, "data-record-filed-why"))).toBe(filing.why);
    expect(textOf(find(live, "data-record-filed-verdict"))).toBe("First mate: still real on main");
    const closed = goal(task({ status: "done", closedReason: "finished", filing }));
    expect(find(closed, "data-record-filed-why")).toBeDefined();
    expect(find(closed, "data-record-filed-verdict")).toBeUndefined();
    // While charted, the reason leads the tab instead, above the goal.
    expect(
      find(goal(task({ status: "open", activity: null, filing })), "data-record-filed-why"),
    ).toBe(undefined);
  });

  // INF-17646's plan, part followup-priority: a normal filing asks the first mate for no verdict,
  // so once started its record does not say they have yet to give one.
  it("leaves the first mate's line out of a started filing with no verdict", () => {
    const html = goal(
      task({ filing: { why: "The names repeat the date", originKey: "FI3-1", verdict: null } }),
    );
    expect(textOf(find(html, "data-record-filed-why"))).toBe("The names repeat the date");
    expect(find(html, "data-record-filed-verdict")).toBeUndefined();
  });

  it("keeps the first mate's declared plan-skip reason in the fold", () => {
    const html = goal(task({ skippedPlanBecause: "One title; inspect it" }));
    expect(textOf(find(html, "data-record-plan-skip"))).toBe("One title; inspect it");
    expect(textOf(find(html, "data-record-words-fold"))).toBe("Why there was no plan");
    expect(find(goal(task()), "data-record-plan-skip")).toBeUndefined();
  });

  it("names every part the fold holds, and draws no fold when it holds nothing", () => {
    expect(
      recordWordsFoldName(
        task({
          status: "active",
          filing: { why: "flaky", originKey: "FI3-1", verdict: null },
          asks: [ask("one", "why does this wait?", now)],
        }),
      ),
    ).toBe("Why it was filed and your 1 message");
    expect(recordWordsFoldName(task())).toBeNull();
    expect(find(goal(task()), "data-record-section")).toBeUndefined();
  });
});

describe("the head above the goal", () => {
  it("leads with a charted filing's reason and the first mate's verdict", () => {
    const filing = {
      why: "it failed twice while I ran the suite",
      originKey: "FI3-1",
      verdict: null,
    };
    const html = renderToStaticMarkup(
      <RecordAttention
        detail={task({ status: "open", activity: null, filing, crewFiling: { state: "unread" } })}
        onOpenChange={() => {}}
      />,
    );
    expect(textOf(find(html, "data-record-why"))).toBe(filing.why);
    expect(textOf(find(html, "data-record-verdict"))).toBe("Your first mate has not said yet.");
  });

  // INF-17646's plan, part followup-priority: nobody asks the first mate to
  // judge a normal filing, so its record does not say they have yet to.
  it("leaves the first mate's line out of a filing that waits for the captain's Start with no verdict", () => {
    const filing = { why: "The names repeat the date", originKey: "FI3-1", verdict: null };
    const html = renderToStaticMarkup(
      <RecordAttention
        detail={task({
          status: "open",
          activity: null,
          filing,
          crewFiling: { state: "yours" },
        })}
        onOpenChange={() => {}}
      />,
    );
    expect(textOf(find(html, "data-record-why"))).toBe(filing.why);
    expect(find(html, "data-record-verdict")).toBeUndefined();
  });

  it("puts a failure's sentence first and says nothing when nothing needs saying", () => {
    const failed = renderToStaticMarkup(
      <RecordAttention
        detail={task({ activity: "interrupted", problem: "The connection dropped - try again." })}
        onOpenChange={() => {}}
      />,
    );
    const box = find(failed, "data-record-attention");
    expect(box?.attribs?.["data-danger"]).toBe("");
    expect(textOf(find(failed, "data-record-attention-title"))).toBe("Work was interrupted");
    expect(renderToStaticMarkup(<RecordAttention detail={task()} onOpenChange={() => {}} />)).toBe(
      "",
    );
  });

  // INF-3169's plan, piece 3: "the facts on the record" - each delivery fact
  // the close as done recorded with how it is known, in the record's own
  // labelled rows (the captain: the first drawing was "too inconsistent with
  // surrounding UI"), under the closed line that says whose word closed it.
  it("lists a close as done's delivery facts as the record's Delivered row, each with how it is known", () => {
    const facts = [
      { basis: "checked" as const, text: "Its own pull request #55 is still open" },
      {
        basis: "stated" as const,
        text: "Result named by the first mate: The meter reads on time.",
      },
      { basis: "unread" as const, text: "Its working copy could not be read" },
    ];
    const closed = task({
      status: "done",
      activity: null,
      closedReason: "finished",
      closedAt: now,
      closing: { at: now, note: null, onWord: true, facts },
    });
    const head = renderToStaticMarkup(<RecordAttention detail={closed} onOpenChange={() => {}} />);
    expect(textOf(find(head, "data-record-context"))).toMatch(/^Finished on your word .*\.$/);
    expect(find(head, "data-record-delivery-facts")).toBeUndefined();

    const html = renderToStaticMarkup(<RecordDelivered detail={closed} />);
    expect(textOf(find(html, "data-task-fact-label"))).toBe(deliveryFactsLabel());
    const list = find(html, "data-record-delivery-facts");
    const rows = (list?.children ?? []).filter((node) => node.type === ElementType.Tag);
    expect(rows.map((row) => [row.attribs?.["data-record-delivery-fact"], textOf(row)])).toEqual(
      facts.map((fact) => [fact.basis, `${fact.text}${DELIVERY_BASIS_WORDS[fact.basis]}`]),
    );

    const plain = task({
      status: "done",
      activity: null,
      closedReason: "finished",
      closedAt: now,
      closing: { at: now, note: "The shoal is sounded." },
    });
    expect(renderToStaticMarkup(<RecordDelivered detail={plain} />)).toBe("");
    expect(
      textOf(
        find(
          renderToStaticMarkup(<RecordAttention detail={plain} onOpenChange={() => {}} />),
          "data-record-context",
        ),
      ),
    ).toMatch(/^Finished .*: The shoal is sounded\.$/);
  });

  // INF-17311's goal: "In every language, a closed task record's line saying
  // how it closed ... read in the window's language."
  it("words how a merge closed in the window's language, its change still the link", () => {
    const url = "https://github.com/demo/repo/pull/57";
    const merged = task({
      status: "done",
      activity: null,
      closedReason: "merged",
      closedAt: now,
      closing: { at: now, note: null },
      delivery: { mode: "direct-pr", prNumber: 57, prUrl: url, ci: "green" },
    });
    const line = inLanguage("de", () =>
      find(
        renderToStaticMarkup(<RecordAttention detail={merged} onOpenChange={() => {}} />),
        "data-record-context",
      ),
    );
    expect(textOf(line)).toMatch(
      /^Zusammengeführt .+ als Pull Request #57\. Die Überprüfungen waren erfolgreich\.$/,
    );
    const link = line?.children?.find((child) => child.attribs?.href);
    expect([link?.attribs?.href, textOf(link)]).toEqual([url, "Pull Request #57"]);
  });

  // INF-17311's goal, as above. A short age in German ends in a period of its
  // own (`46 Min.`), so a sentence that ended on it read `vor 46 Min..`.
  it("ends the line in one period whichever way the language shortens the time", () => {
    const at = now - 46 * 60_000;
    const closes: Partial<TaskDetail>[] = [
      { closedReason: "merged" },
      {
        closedReason: "finished",
        closing: { at, onWord: true, note: "finished on the captain's word" },
      },
      {
        closedReason: "superseded",
        closing: {
          at,
          note: "Carried on by DEMO-51",
          noteSaid: { m: "feedCarriedOnBy", a: { key: "DEMO-51" } },
        },
      },
    ];
    const lines = (language: string) =>
      inLanguage(language, () =>
        closes.map((close) =>
          textOf(
            find(
              renderToStaticMarkup(
                <RecordAttention
                  detail={task({ status: "done", activity: null, closedAt: at, ...close })}
                  onOpenChange={() => {}}
                />,
              ),
              "data-record-context",
            ),
          ),
        ),
      );
    expect(lines("de")).toEqual([
      "Zusammengeführt (vor 46 Min.).",
      "Abgeschlossen auf dein Wort hin (vor 46 Min.).",
      "Fortgeführt von DEMO-51, vor 46 Min. geschlossen.",
    ]);
    for (const language of CATALOG_LANGUAGES)
      if (!isPseudoLanguage(language))
        for (const line of lines(language)) expect(line).toMatch(/[^.。][.。]$/);
  });

  // INF-17283: "In every language, the desktop task record's Delivered row
  // and Pull requests row show their labels and their fixed words in that
  // language." An older close's facts hold only the English it saved.
  it("words the Delivered row's label and how each fact is known in the window's language", () => {
    const facts = [
      { basis: "checked" as const, text: "Pull request #55 merged" },
      { basis: "stated" as const, text: "Result named by the first mate: 0.4.2 is out." },
      { basis: "unread" as const, text: "Its working copy could not be read" },
    ];
    const closed = task({
      status: "done",
      activity: null,
      closedReason: "finished",
      closedAt: now,
      closing: { at: now, note: null, facts },
    });
    const html = inLanguage("de", () => renderToStaticMarkup(<RecordDelivered detail={closed} />));
    expect(textOf(find(html, "data-task-fact-label"))).toBe("Geliefert");
    const list = find(html, "data-record-delivery-facts");
    expect(list?.children?.map((row) => row.children?.map(textOf))).toEqual([
      ["Pull request #55 merged", "Geprüft"],
      ["Result named by the first mate: 0.4.2 is out.", "Wie angegeben"],
      ["Its working copy could not be read", "Nicht gelesen"],
    ]);
  });

  // Intent (INF-17293): "the sentences a task record's Delivered row lists
  // read in the window's language, for closes saved from then on".
  it("words a delivery fact in the window's language, the first mate's own words and an older close's line as saved", () => {
    const facts = [
      {
        basis: "checked" as const,
        ...saidLine(said("recordDeliveredOwnPullOpen", { change: "#55" })),
      },
      {
        basis: "stated" as const,
        ...saidLine(said("recordDeliveredResult", { evidence: "The meter reads on time." })),
      },
      { basis: "unread" as const, text: "Its working copy could not be read" },
    ];
    const closed = task({
      status: "done",
      activity: null,
      closedReason: "finished",
      closedAt: now,
      closing: { at: now, note: null, facts },
    });
    const lines = (language: string) =>
      inLanguage(language, () => {
        const list = find(
          renderToStaticMarkup(<RecordDelivered detail={closed} />),
          "data-record-delivery-facts",
        );
        return (list?.children ?? [])
          .filter((node) => node.type === ElementType.Tag)
          .map((row) => textOf(row));
      });
    const starts = (words: string[]) => words.map((word) => expect.stringMatching(`^${word}`));
    expect(lines("en")).toEqual(starts(facts.map((fact) => fact.text)));
    expect(lines("de")).toEqual(
      starts([
        "Ihr eigener Pull Request #55 ist noch offen",
        "Vom ersten Offizier genanntes Ergebnis: The meter reads on time.",
        "Its working copy could not be read",
      ]),
    );
  });

  // The approved cost-limit plan promises "$12 of $50" in the record.
  // The queue regression requires a compact cell, with its full explanation
  // still available to a person focusing the amount rather than a new row.
  it("keeps the spend amount visible and the family/source explanation accessible in a focusable cell", () => {
    const cost = { usd: 12, unpriced: 1, limit: { usd: 50 }, source: "project" as const };
    const html = renderToStaticMarkup(<RecordCost cost={cost} />);
    const amount = find(html, "data-record-cost");
    expect(textOf(amount)).toBe("$12 of $50");
    expect(amount?.attribs?.["aria-label"]).toBe(
      "$12 of $50 · Estimated · Includes all parts · Project limit · 1 unpriced response",
    );
    expect(amount?.attribs?.tabindex).toBe("0");
    expect(amount?.attribs?.role).toBe("img");
  });

  // Intent (INF-17525): "the values under a task record's Load and Cost labels
  // read in the window's language from the catalog".
  it("words the spend and its explanation in the window's language", () => {
    const spoken = (cost: TaskCostView) =>
      inLanguage(
        "de",
        () =>
          find(renderToStaticMarkup(<RecordCost cost={cost} />), "data-record-cost")?.attribs?.[
            "aria-label"
          ],
      );
    expect(spoken({ usd: 12.5, unpriced: 3, limit: { usd: 50 }, source: "app" })).toBe(
      "12,50\u00a0$ von 50\u00a0$ · Geschätzt · Alle Teile eingerechnet · Grenze der App · 3 Antworten ohne Preis",
    );
    expect(spoken({ usd: 0, unpriced: 0, limit: { none: true }, source: "task" })).toBe(
      "0\u00a0$ · Keine Grenze · Geschätzt · Alle Teile eingerechnet · Grenze der Aufgabe",
    );
  });

  it("names a parent, what it waits on and holds up, and its parts as rows", () => {
    const html = renderToStaticMarkup(
      <RecordRelations
        detail={task({
          parentId: "task-parent",
          blockedBy: ["DEMO-38"],
          blocks: ["DEMO-43"],
          children: { total: 3, closed: 1 },
        })}
        parentKey="DEMO-1"
      />,
    );
    expect(textOf(find(html, "data-record-fact"))).toBe("DEMO-1");
    expect(html.indexOf('data-record-fact="parent"')).toBeLessThan(
      html.indexOf('data-record-fact="blocked-by"'),
    );
    expect(html).toContain("DEMO-38");
    expect(html).toContain("DEMO-43");
    expect(html).toContain("1 of 3 closed");
    // Part of names a key, never an id: until the parent's key is read, no row.
    expect(
      renderToStaticMarkup(
        <RecordRelations detail={task({ parentId: "task-parent" })} parentKey={undefined} />,
      ),
    ).toBe("");
  });

  // INF-6805: "there's no way to see children parts", and "the parts list
  // should be foldable".
  it("lists a parent's parts in filing order in a fold, each with its word", () => {
    const merged = task({
      id: "p1",
      key: "DEMO-51",
      title: "Plan the import",
      status: "done",
      activity: null,
      closedReason: "merged",
    });
    const open = task({
      id: "p2",
      key: "DEMO-52",
      title: "Bring secrets",
      status: "open",
      activity: null,
      startPolicy: "on-request",
    });
    const answered = task({
      id: "p3",
      key: "DEMO-53",
      title: "Ask about vaults",
      status: "done",
      activity: null,
      closedReason: "answered",
    });
    const parts = (list: TaskDetail[], open = true) =>
      renderToStaticMarkup(
        <RecordRelations
          detail={task({
            children: {
              total: list.length,
              closed: list.filter((p) => p.status === "done").length,
            },
            parts: list,
          })}
          parentKey={undefined}
          partsOpen={open}
        />,
      );
    const html = parts([merged, open, answered]);
    const rows = [...html.matchAll(/data-record-part="([^"]+)"/g)].map((match) => match[1]);
    expect(rows).toEqual(["DEMO-51", "DEMO-52", "DEMO-53"]);
    expect(textOf(find(html, "data-record-fact"))).toBe("2 of 3 closed");
    expect(html).toMatch(/Plan the import.*DEMO-51.*Merged/);
    expect(html).toMatch(/Bring secrets.*DEMO-52.*Backlog/);
    expect(html).toMatch(/Ask about vaults.*DEMO-53.*Answered/);
    expect(find(html, "data-record-parts")?.attribs?.open).toBeDefined();
    expect(find(parts([merged, open], false), "data-record-parts")?.attribs?.open).toBeUndefined();
    // Past eight parts, the closed ones fold behind one counted line; the open ones always show.
    const closed = Array.from({ length: 8 }, (_, index) =>
      task({ ...merged, id: `c${index}`, key: `DEMO-6${index}` }),
    );
    const many = parts([...closed, open]);
    expect(textOf(find(many, "data-record-parts-closed"))).toBe("8 closed parts");
    expect([...many.matchAll(/data-record-part="([^"]+)"/g)].map((match) => match[1])).toEqual([
      "DEMO-52",
    ]);
    const eight = parts([...closed.slice(1), open]);
    expect(find(eight, "data-record-parts-closed")).toBeUndefined();
    expect([...eight.matchAll(/data-record-part=/g)]).toHaveLength(8);
  });

  // INF-6845's approved plan, piece 3: "the Info tab's Issue row" is
  // removed; a detail an older home still sends with an issue draws no row.
  it("draws no Issue row for a detail that still carries an issue", () => {
    const url = "https://github.com/octo/meter/issues/7";
    const html = renderToStaticMarkup(
      <RecordRelations detail={task({ issue: { number: 7, url } })} parentKey={undefined} />,
    );
    expect(html).not.toContain(url);
    expect(html).not.toContain("#7");
    expect(html).not.toContain(">Issue<");
  });
});
