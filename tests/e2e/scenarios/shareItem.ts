import { WRITE_ANSWERED_LEAD } from "../../../src/core/orchestrator/deliveryWakes";
import { SHARE_COMMAND } from "../../../src/shared/listingShare";
import type { ScriptedCall } from "../../helpers/scriptedCalls";
import { shellAnswers } from "../browserScript";
import type { Scenario, ScenarioAnswer } from "../mockProvider";
import { providerToolCalls, sinceLastUser } from "../providerRequest";

/**
 * The crewmate of a share started from Settings (docs/listing-share.md).
 * Hermetic replay of the host's part, not a claim that a live model follows
 * the Share runbook: the stand-in copies the item from the folder its brief or
 * the share command's list names, adds what every share needs, drafts it, and
 * puts what the app answered on a card - the kept share, the reason it was
 * stopped, or the sign-in it lacks. After the click it follows the listing
 * until it is live. One started by Take back in Community asks to take the
 * listing back, and finishes once it is.
 */
export const SHARE_ASKED = "share my tokyo clock panel so anyone can add it";
const ASKED_GOAL = `Share the captain's panel "Tokyo" for others to add, with the share-item skill.`;
const LICENSE = "MIT License\n\nCopyright (c) 2026 octo\n";
export const cardTitles = {
  ask: (name: string) => `Share ${name} publicly?`,
  blocked: (name: string) => `${name} is not ready to share`,
  signIn: (name: string) => `Sign in to GitHub to share ${name}`,
  live: (name: string) => `${name} is live`,
  takeBack: (name: string) => `Take ${name} back?`,
};

const call = (scripted: ScriptedCall): ScenarioAnswer => ({ calls: [scripted] });
const bash = (command: string) => call({ name: "bash", args: { command } });
const report = (text: string, more: Record<string, unknown> = {}) =>
  call({ name: "report", args: { text, summary: text, ...more } });

export const shareItem: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!wantsStream) return undefined;
    if (isFirstmate) {
      const { user, results } = sinceLastUser(body);
      if (!user.includes(SHARE_ASKED)) return undefined;
      if (results.length === 0)
        return call({
          name: "spawn_crewmate",
          args: { title: "Share Tokyo", goal: ASKED_GOAL, user_words: SHARE_ASKED },
        });
      return { text: "Share Tokyo is started; its card shows everything before it is public." };
    }
    const back = /Take back the listing of the captain's (panel|runbook) \\?"([^"\\]+)\\?"/.exec(
      body,
    );
    const listed = new RegExp(`Run ${SHARE_COMMAND} withdraw ([a-z0-9-]+)`).exec(body)?.[1];
    const item = back ?? /Share the captain's (panel|runbook) \\?"([^"\\]+)\\?"/.exec(body);
    // Settings names the folder; asked in words, the crewmate reads it from the command's list.
    const told = /its folder on this computer is ([^"\\]+?)\. Copy it before/.exec(body)?.[1];
    if (!item || !(back ? listed : told || body.includes(SHARE_ASKED))) return undefined;
    const [, kind, name = ""] = item;
    const { asked, answers } = shellAnswers(body, (words) => words.includes(WRITE_ANSWERED_LEAD));
    const said = answers.filter((one) => one !== undefined);
    // A command that became a background job answers on the turn its end starts.
    if (said.length < answers.length) return { text: "" };
    // An answer past the shell's limit is kept for the task's next share command, which reads it.
    const late = (one: string) =>
      /running: (?:draft|list|status|withdraw)|is still running, so this/.test(one);
    if (late(said.at(-1) ?? "")) return bash(`${SHARE_COMMAND} status`);
    const results = said.filter((one) => !late(one));
    const last = results.at(-1) ?? "";
    if (body.includes(WRITE_ANSWERED_LEAD)) {
      const waits = () =>
        report(`${name} is public and waits for its review.`, {
          check_back: { minutes: 1, waiting_for: "the listing's review" },
        });
      if (results.length === 0)
        return asked.includes(WRITE_ANSWERED_LEAD) ? waits() : bash(`${SHARE_COMMAND} status`);
      const done = providerToolCalls(body).at(-1);
      if (done?.name === "report")
        return { text: done.args.check_back ? "Waiting for the review." : "Done." };
      if (done?.name === "emit_card" && last.includes("Card shown"))
        return report(`${name} is live.`);
      const state = /^state: "?([a-z ]+)/m.exec(last)?.[1];
      if (state === "taken back") return report(`${name} is taken back.`, { finished: true });
      if (state === "listed" && !back)
        return call({
          name: "emit_card",
          args: {
            id: "share-live",
            title: cardTitles.live(name),
            body: `<p>Anyone can add ${name} now.</p>`,
            actions: [],
          },
        });
      if (state === "waiting") return waits();
      throw new Error(`${name} is not ${back ? "taken back" : "live"}: ${last}`);
    }
    let folder = told;
    if (!back && !folder) {
      const list = results.shift();
      if (list === undefined) return bash(`${SHARE_COMMAND} list`);
      folder = new RegExp(`^\\s*${kind},[^,]+,${name},"?([^"\\n]+)`, "m").exec(list)?.[1];
      if (!folder) throw new Error(`The list names no folder for ${name}: ${list}`);
    }
    if (results.length === 0) {
      if (back || !folder) return bash(`${SHARE_COMMAND} withdraw ${listed}`);
      const id = folder.split("/").at(-1);
      const manifest = kind === "panel" ? "manifest.json" : "runbook.json";
      const license = kind === "panel" ? "LICENSE" : "LICENSE.txt";
      const edit = `const f=process.argv[1],fs=require("fs"),j=JSON.parse(fs.readFileSync(f));${kind === "panel" ? 'j.name="octo";' : ""}j.version="1.0.0";fs.writeFileSync(f,JSON.stringify(j,null,2)+"\\n")`;
      return bash(
        [
          `cp -R '${folder}' ./${id}`,
          `node -e '${edit}' ./${id}/${manifest}`,
          `printf '%s' '${LICENSE}' > ./${id}/${license}`,
          `${SHARE_COMMAND} draft --folder "$PWD/${id}" --name "${name}" --description "${kind === "panel" ? "Shows the time in Tokyo." : "Keeps a reading list beside your work."}" --license MIT`,
        ].join(" && "),
      );
    }
    if (results.length > 2) return { text: "The card waits for the captain." };
    if (results.length === 2) return report("A card waits for the captain.");
    const ask = /ask: (wa[0-9a-f]+)/.exec(last)?.[1];
    const why = (/- ([^\n]+)/.exec(last)?.[1] ?? last).replace(/["”]+$/, "");
    const notNow = { id: "not-now", label: "Not now", declines: true };
    if (ask)
      return call({
        name: "emit_card",
        args: {
          id: "share-review",
          title: back ? cardTitles.takeBack(name) : cardTitles.ask(name),
          body: back
            ? `<p>Nobody can add ${name} any more. People who added it keep their copy.</p>`
            : `<p>Others get ${name} as it works here. I added a version and the MIT license.</p>`,
          actions: [{ id: "publish", effect: { kind: "request_write", ask } }, notNow],
        },
      });
    if (last.includes("No GitHub account is signed in"))
      return call({
        name: "emit_card",
        args: {
          id: "share-review",
          title: cardTitles.signIn(name),
          body: "<p>A share goes under your own GitHub account.</p>",
          actions: [
            {
              id: "sign-in",
              label: "Sign in to GitHub",
              default: true,
              effect: { kind: "open", target: "projects", sign_in: "github.com" },
            },
            notNow,
          ],
        },
      });
    return call({
      name: "emit_card",
      args: {
        id: "share-review",
        title: cardTitles.blocked(name),
        body: `<p>${why.replaceAll("<", "&lt;")}</p>`,
        asking: true,
        actions: [
          { id: "rework", label: "Rework the copy", default: true },
          { id: "leave", label: "Leave it unshared" },
        ],
      },
    });
  };
