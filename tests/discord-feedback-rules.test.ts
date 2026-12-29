import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { checkWrite, FORM_KINDS, issueShape } from "../scripts/intake/feedback-check.mjs";
import { ANA, answerTo, CREW, idAt, said } from "./helpers/discordFeedbackFixture";

// INF-20737's approved plan: both rules' saved text is printed by rule-text.mjs, and the page quotes it.
it.each(["discord-feedback", "discord-feedback-answers"])(
  "prints the %s prompt the page quotes, with the hash a reader compares",
  (rule) => {
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ["scripts/intake/rule-text.mjs", "--rule", rule, ...args], {
        encoding: "utf8",
      });
    expect(run("--check").stdout).toMatch(/^Rule text [0-9a-f]{12} matches the page\.\n$/);
    const last = run().stdout.trimEnd().split("\n").at(-1)!;
    expect(run("--check", "--saved", `Saved rule: ${last}`).status).toBe(0);
    const stale = run("--check", "--saved", "Rule text 0123456789ab");
    expect(stale.status).toBe(1);
    expect(stale.stdout).toContain(`--rule ${rule} prints`);
  },
);

// The same plan: a message is under 600 characters and holds no address but the one for security reports.
it("lets every message the page gives the bot pass the check before it is sent", () => {
  const page = readFileSync("docs/discord-feedback.md", "utf8");
  const words = page.split("\n## What the bot says\n")[1]!.split("\n## ")[0]!;
  const messages = [...words.matchAll(/^\| [^|]+ \| ([^|]+) \|$/gm)]
    .map(([, message]) => message!)
    .slice(2);
  expect(messages).toHaveLength(12);
  const time = Date.parse("2026-12-20T12:00:00Z");
  const post = said(idAt(time), ANA, time);
  const target = { thread: post.id, message: post.id, matter: 1 };
  const saved = {
    login: CREW,
    issues: [],
    comments: null,
    thread: [post],
    posts: [],
    sent: { total: 0, messages: [] },
  };
  for (const message of messages)
    expect(
      checkWrite({
        write: "answer",
        draft: answerTo(target, ANA, message),
        target,
        saved,
        now: time,
        readAt: post.time,
      }),
      message,
    ).toEqual([]);
});

// The captain's ask is an issue GitHub's own checks handle, so what the page shows a reader must pass the forms' check.
it("gives a reader issue shapes that pass the check for every form", () => {
  const section = readFileSync("docs/discord-feedback.md", "utf8")
    .split("\n### The issue it drafts\n")[1]!
    .split("\n## ")[0]!;
  const shape = section.match(/```markdown\n([\s\S]*?)```/)![1]!;
  expect(issueShape(shape, "bug")).toEqual([]);
  for (const kind of FORM_KINDS) {
    const headings = [
      ...section.match(new RegExp(`^- an? ${kind}: (.*)$`, "m"))![1]!.matchAll(/`(### [^`]+)`/g),
    ].map(([, heading]) => `${heading}\n\nWords.`);
    expect(issueShape([shape.split("\n")[0], ...headings].join("\n\n"), kind), kind).toEqual([]);
  }
});
