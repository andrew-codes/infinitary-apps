import { sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type McpPolicy, NO_MCP_POLICY, policyEntryText } from "@shared/mcpPolicy";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import { SECRET_QUESTION_WORDS, SECRETS_WORDS } from "@shared/secrets";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeOpened,
  opened,
  STAND_IN,
  serviceIn,
  task,
} from "../../../tests/helpers/mcpIntegrationHome";
import {
  addedNote,
  NOTES_ADD_TOOL,
  NOTES_KEY_VARIABLE,
  publishNotes,
  SAMPLE_NOTES,
} from "../../../tests/helpers/mcpStandIn";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { decisionMessage } from "./approvals";
import { SECRET_GIVE_COMMAND_WORDS } from "./commandWords";
import type { SecretGiveEnded, SecretGiveRequest } from "./give";
import { cardOfUse, DEVICE, enrolled, type Fixture, fixture, signRows } from "./settingsTestKit";

vi.setConfig({ testTimeout: 15_000 });

// This file starts stand-in servers and is not about the utility-QoS clamp,
// so what the binding spawns runs at this run's own priority
// (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

afterEach(closeOpened);

// Intent: INF-17632, from the captain's words "the app should NEVER rely on
// the user to do manual steps like this ... the user should only need to grant
// permissions": one Allow hands a kept secret to a connection's program, which
// has it at every start; the press keeps what was allowed on the connection,
// and a failure changes nothing. Secrets, its card and confirmation path, the
// connections and the MCP client are the real ones; custody and the person's
// confirmation are stand-ins, and the program is the notes stand-in, which
// stops when its key is missing or wrong.
const SECRET = "notes-key";
/** What `fixture`'s put keeps under that reference. */
const VALUE = `invented-${SECRET}`;
/** An organization's list that leaves the notes program out. */
const OTHER_PROGRAM_ONLY: McpPolicy = {
  ...NO_MCP_POLICY,
  allowedMcpServers: [[policyEntryText({ serverCommand: ["/usr/bin/true"] }) ?? ""]],
};

async function home() {
  const root = scratchDir("secret-give-");
  const heard: { task: string | null; ended: SecretGiveEnded }[] = [];
  const failures: string[] = [];
  const rules: string[] = [];
  let connections: ReturnType<typeof serviceIn>["service"] | undefined;
  const options = {
    canConfirm: true as boolean,
    joined: {
      connections: () => connections?.keyHandOver,
      listening: () => [...rules],
      gave: (asker, ended) => heard.push({ task: asker, ended }),
      notGiven: (secret, connection) => failures.push(`${secret} to ${connection}`),
    },
  } satisfies Parameters<typeof fixture>[0];
  const f = fixture(options);
  const policy: { mcp: McpPolicy } = { mcp: NO_MCP_POLICY };
  const { service, close } = serviceIn(root, f.settings, { mcpPolicy: () => policy.mcp });
  connections = service;
  opened.push({ service, close });
  await f.put(SECRET);
  const book = join(root, "notes.json");
  const program = `'${process.execPath}' '${STAND_IN}' stdio modern '${book}'`;
  const serveNotes = (key?: string) =>
    publishNotes(book, { notes: [...SAMPLE_NOTES], ...(key ? { key } : {}) });
  serveNotes();
  const row = (name = "Notes") => service.view().integrations.find((one) => one.name === name);
  const give = (input: Partial<SecretGiveRequest> = {}, asker: string | null = task.taskId) => {
    const request: SecretGiveRequest = {
      id: "notes",
      reason: "The notes service needs its key",
      secret: SECRET,
      to: { connection: "Notes", variable: NOTES_KEY_VARIABLE },
      ...input,
    };
    const command = f.settings.commandFor({ task: asker ?? "" });
    return asker ? command.give?.(request) : f.settings.firstMateAsks().give(request);
  };
  const card = () => f.up().find((one) => one.id === cardOfUse(f));
  return {
    f,
    root,
    service,
    program,
    serveNotes,
    row,
    give,
    card,
    options,
    policy,
    heard,
    failures,
    rules,
    /** The hidden copies connections hold: every entry the crew's list leaves out. */
    copies: async () => (await f.entries()).filter((entry) => !entry.discoverable),
    ended: () => vi.waitFor(() => expect(heard).toHaveLength(1), { timeout: 10_000 }),
  };
}

/** A saved connection whose service has begun to need a key, with Always allow on its adding action. */
async function keyless() {
  const h = await home();
  const { id } = await h.service.add("mcp", { name: "Notes", runs: h.program });
  h.service.setRule(id, NOTES_ADD_TOOL, true, h.row()?.runsRevision);
  h.serveNotes(VALUE);
  return { ...h, id };
}

const addNote = (h: Pick<Awaited<ReturnType<typeof home>>, "service">) =>
  h.service.call(task, "Notes", NOTES_ADD_TOOL, { text: "Book the van" }, "Add the note.");

describe("handing a kept secret to a connection", () => {
  it("gives it with one Allow, keeps what was allowed there, and tells its asker once without the value", async () => {
    const h = await keyless();
    h.rules.push("Friday digest");
    expect(await h.give()).toEqual({ give: "notes", state: "waiting" });
    const card = h.card();
    expect(card?.title).toBe(SECRET_GIVE_WORDS.title(SECRET, "Notes"));
    expect(card?.actions.map(({ label }) => label).sort()).toEqual(
      [SECRET_GIVE_WORDS.allow, SECRETS_WORDS.deny].sort(),
    );
    const body = wordsOf(card?.body ?? "");
    for (const fact of [
      SECRET,
      "Notes",
      NOTES_KEY_VARIABLE,
      "The notes service needs its key",
      SECRET_GIVE_WORDS.usedValue,
      ...SECRET_GIVE_WORDS.staysLines({
        actions: [NOTES_ADD_TOOL],
        groups: [],
        events: ["Friday digest"],
      }),
    ])
      expect(body).toContain(fact);

    await h.f.click(SECRET_GIVE_WORDS.allow, card);
    await h.ended();
    expect(h.heard).toEqual([
      {
        task: task.taskId,
        ended: {
          give: "notes",
          state: "given",
          secret: SECRET,
          connection: "Notes",
          variable: NOTES_KEY_VARIABLE,
        },
      },
    ]);
    expect(h.f.confirms()).toBe(1);
    expect(h.f.reasons).toEqual([SECRET_GIVE_WORDS.confirm]);
    const [copy, ...others] = await h.copies();
    expect(others).toEqual([]);
    expect(copy).toMatchObject({ forProgram: true, source: { ref: SECRET, version: 1 } });
    expect(h.row()).toMatchObject({
      health: "ok",
      runs: `${NOTES_KEY_VARIABLE}={secret:${copy?.ref}} ${h.program}`,
    });
    // Always allow stands, and the next start asks nothing.
    expect((await addNote(h)).text).toContain(addedNote(SAMPLE_NOTES.length + 1));
    await h.service.check(h.id);
    expect(h.row()?.health).toBe("ok");
    expect(h.f.confirms()).toBe(1);

    const said = JSON.stringify([h.f.cards, h.heard, h.failures, await h.f.settings.view()]);
    expect(said).not.toContain(VALUE);
    expect(readFileSync(join(h.root, "mcp.json"), "utf8")).not.toContain(VALUE);

    await h.service.remove(h.id);
    expect(await h.copies()).toEqual([]);
  });

  it("changes nothing when the program does not start with it, and says so by name", async () => {
    const h = await keyless();
    h.serveNotes("another-services-key");
    const before = readFileSync(join(h.root, "mcp.json"), "utf8");
    await h.give();
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await h.ended();
    expect(h.heard[0]?.ended.state).toBe("failed");
    await vi.waitFor(() => expect(h.failures).toEqual([`${SECRET} to Notes`]));
    expect(readFileSync(join(h.root, "mcp.json"), "utf8")).toBe(before);
    expect(await h.copies()).toEqual([]);
    // The live program from before still answers, under the same Always allow.
    expect((await addNote(h)).text).toContain(addedNote(SAMPLE_NOTES.length + 1));
  });

  it("adds a connection that cannot start without its key, with the same press", async () => {
    const h = await home();
    h.serveNotes(VALUE);
    await expect(h.service.add("mcp", { name: "Notes", runs: h.program })).rejects.toThrow();
    await h.give(
      { to: { connection: "Notes", variable: NOTES_KEY_VARIABLE, runs: h.program } },
      null,
    );
    expect(h.f.settings.firstMateAsks().giveCard("notes")).toBe(h.card()?.id);
    expect(h.card()?.body).toContain(SECRET_GIVE_WORDS.added);
    expect(h.row()).toBeUndefined();
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await h.ended();
    expect(h.heard[0]).toMatchObject({ task: null, ended: { state: "given" } });
    expect(h.row()?.health).toBe("ok");
  });

  it("gives nothing on Not now or once its asker withdraws it", async () => {
    const h = await keyless();
    await h.give();
    await h.f.click(SECRETS_WORDS.deny, h.card());
    await h.ended();
    expect(h.heard[0]?.ended.state).toBe("not-given");
    await h.give({ id: "again" });
    expect(await h.f.settings.commandFor({ task: task.taskId }).cancelGive?.("again")).toBe(true);
    expect(h.card()).toBeUndefined();
    expect(h.heard).toHaveLength(1);
    expect(await h.copies()).toEqual([]);
    expect(h.f.confirms()).toBe(0);
  });

  it.each([
    [
      "an action was set to Always allow",
      (h: Awaited<ReturnType<typeof keyless>>) =>
        h.service.setRule(h.id, "list_notes", true, h.row()?.runsRevision),
    ],
    [
      "the whole group its card's action belongs to was set to Always allow",
      // The group's one action is allowed on the card already, so the press adds only later actions.
      (h: Awaited<ReturnType<typeof keyless>>) =>
        h.service.setGroupRule(h.id, "changes", true, h.row()?.runsRevision),
    ],
    [
      "an event rule began to listen",
      (h: Awaited<ReturnType<typeof keyless>>) => h.rules.push("Friday digest"),
    ],
    [
      "its command was edited",
      (h: Awaited<ReturnType<typeof keyless>>) => {
        h.serveNotes();
        return h.service.editRuns(h.id, `${h.program} later`, h.row()?.runsRevision);
      },
    ],
  ])("gives nothing when %s after its card was drawn", async (_what, change) => {
    const h = await keyless();
    await h.give();
    const drawn = h.card();
    await change(h);
    const before = readFileSync(join(h.root, "mcp.json"), "utf8");
    await h.f.click(SECRET_GIVE_WORDS.allow, drawn).catch(() => undefined);
    await h.ended();
    expect(h.heard[0]?.ended.state).toBe("changed");
    expect(readFileSync(join(h.root, "mcp.json"), "utf8")).toBe(before);
    expect(await h.copies()).toEqual([]);
  });

  it("shows the PATH word that decides which program runs, on the card and an approving device, and no other key", async () => {
    const h = await home();
    const runs = `PATH='/opt/notes tools:/usr/bin' ${h.program}`;
    await enrolled(h.f);
    await h.service.add("mcp", { name: "Notes", runs });
    await h.give();
    const shown = async () =>
      (await h.f.settings.approvals(DEVICE)).waiting[0]?.facts.map(({ value }) => value);
    expect(wordsOf(h.card()?.body ?? "")).toContain(runs);
    expect(await shown()).toContain(runs);
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await h.ended();
    expect(h.heard[0]?.ended.state).toBe("given");
    await h.give({ id: "again", to: { connection: "Notes", variable: "OTHER_KEY" } });
    expect(await shown()).toContain(runs);
  });

  it("answers the same ask after a restart with how that give ended", async () => {
    const h = await keyless();
    await h.give({ id: "refused" });
    await h.f.click(SECRETS_WORDS.deny, h.card());
    h.serveNotes("another-services-key");
    await h.give({ id: "failing" });
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await vi.waitFor(() => expect(h.heard).toHaveLength(2), { timeout: 10_000 });
    await h.f.restart();
    expect(await h.give({ id: "refused" })).toMatchObject({ state: "not-given" });
    expect(await h.give({ id: "failing" })).toMatchObject({ state: "failed" });
  });

  it("refuses before any card, saying what passes", async () => {
    const h = await keyless();
    const refusal = async (input: Partial<SecretGiveRequest>) => {
      const answer = await h.give({ id: `r-${Math.random().toString(36).slice(2, 8)}`, ...input });
      return answer?.state === "unavailable" ? answer : undefined;
    };
    const to = (connection: string, variable = NOTES_KEY_VARIABLE, runs?: string) => ({
      to: { connection, variable, ...(runs ? { runs } : {}) },
    });
    expect(await refusal({ secret: "no-such-key" })).toMatchObject({ refused: "secret" });
    expect(await refusal(to("Calendar"))).toMatchObject({ refused: "connection" });
    expect(await refusal(to("Notes", "PATH"))).toMatchObject({ refused: "variable" });
    expect(await refusal(to("Notes", "NODE_OPTIONS"))).toMatchObject({ refused: "variable" });
    expect(await refusal(to("Notes", NOTES_KEY_VARIABLE, h.program))).toMatchObject({
      refused: "name",
    });
    expect(await refusal(to("Fresh", NOTES_KEY_VARIABLE, `TOKEN=abc ${h.program}`))).toMatchObject({
      refused: "runs",
    });
    expect(
      await refusal(to("Fresh", NOTES_KEY_VARIABLE, "https://mcp.example.com/mcp")),
    ).toMatchObject({ refused: "not-a-program" });
    h.policy.mcp = OTHER_PROGRAM_ONLY;
    // The crew reads English whatever the captain's language, and never the captain's own sentence.
    expect(await refusal(to("Notes"))).toMatchObject({
      refused: "policy",
      help: SECRET_GIVE_COMMAND_WORDS.refused.policy,
    });
    expect(h.f.cards).toEqual([]);
  });

  it("refuses where nobody can confirm an Allow", async () => {
    const h = await home();
    h.options.canConfirm = false;
    await h.service.add("mcp", { name: "Notes", runs: h.program });
    expect(await h.give()).toMatchObject({ state: "unavailable", refused: "cannot-confirm" });
    expect(h.f.cards).toEqual([]);
  });

  it("updates its connections on Replace and names them on Forget", async () => {
    const h = await keyless();
    await h.give();
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await h.ended();
    const [kept] = (await h.f.entries()).filter((entry) => entry.ref === SECRET);
    h.serveNotes("renewed-notes-key");
    const view = await h.f.settings.put({
      ref: SECRET,
      label: SECRET,
      value: "renewed-notes-key",
      expectedVersion: kept?.version ?? 0,
      expectedRevision: kept?.revision ?? null,
      environment: "",
    });
    expect(view.message).toBe(SECRET_GIVE_WORDS.saved(["Notes"], [], SECRETS_WORDS.saved));
    const [copy] = await h.copies();
    expect(copy?.source).toEqual({ ref: SECRET, version: 2 });
    await vi.waitFor(async () => {
      await h.service.check(h.id);
      expect(h.row()?.health).toBe("ok");
    });

    // A connection the organization's policy stops still holds its copy.
    h.policy.mcp = OTHER_PROGRAM_ONLY;
    await h.f.settings.action({ kind: "forget", ref: SECRET });
    const question = (await h.f.settings.view()).question;
    expect(question?.title).toBe(SECRET_QUESTION_WORDS.forgetTitle(SECRET));
    expect(JSON.stringify(question)).toContain(SECRET_GIVE_WORDS.forgetHolds(["Notes"]));
  });

  it("takes one Allow signed by an approving device, with no confirmation at home", async () => {
    const h = await keyless();
    const key = await enrolled(h.f);
    const confirmed = h.f.confirms();
    await h.give();
    const card = cardOfUse(h.f);
    const [waiting] = (await h.f.settings.approvals(DEVICE)).waiting;
    expect(waiting?.facts.map(({ value }) => value)).toEqual(
      expect.arrayContaining(["Notes", NOTES_KEY_VARIABLE, SECRET_GIVE_WORDS.usedValue]),
    );
    expect(waiting?.card).toBe(card);
    // A signature for Only this time, which an older phone makes, allows no give.
    const once = await signRows(h.f, key, [waiting?.request ?? ""], h.card()?.actions[0]?.id);
    expect((await h.f.settings.decideRemotely(once.input(card, []))).state).toBe("waiting");
    await h.f.settings.decideRemotely(await signOne(h.f, key));
    await h.ended();
    expect(h.heard[0]?.ended.state).toBe("given");
    expect(h.f.confirms()).toBe(confirmed);
  });
});

/** The one waiting use's Allow, signed as a phone or another Mac signs it. */
async function signOne(f: Fixture, key: Awaited<ReturnType<typeof enrolled>>) {
  const { home, device, waiting } = await f.settings.approvals(DEVICE);
  const [use] = waiting;
  if (!home || !device || !use?.nonce) throw new Error("No challenge for the enrolled device.");
  const { request, digest, nonce, expires } = use;
  const { generation } = device;
  const fields = { home, device: DEVICE, generation, request, digest, nonce, expires };
  return {
    kind: "allow" as const,
    request,
    device: DEVICE,
    generation,
    nonce,
    signature: sign("sha256", Buffer.from(decisionMessage(fields)), key).toString("base64"),
  };
}

/** A card body's words as a person reads them, tags and entities out. */
const wordsOf = (html: string) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
