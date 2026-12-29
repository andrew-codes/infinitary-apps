import { randomBytes, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import {
  type DraftListing,
  SHARE_COMMAND,
  type ShareAskFacts,
  type ShareItem,
  shareVersion,
} from "@shared/listingShare";
import { fencedAnswer } from "@shared/outsideData";
import type { WriteAskOutcome } from "@shared/writeAsk";
import { isRegistryComment } from "../../../scripts/registry/rules.mjs";
import { copyPlainTree } from "../plugins/pluginSource";
import { checkShare, refusalLines } from "./shareCheck";
import { type DraftHost, type DraftInput, draftShare, draftWithdrawal } from "./shareDraft";
import type { ShareGitHub } from "./shareGitHub";
import { listingBranch } from "./sharePublish";

/**
 * What `infinitary-share-axi` reaches for one task (docs/listing-share.md;
 * docs/axi-commands.md, "The share command"): the check, a draft kept for
 * the captain's click, what became of it on GitHub, and finishing a share
 * that stopped after that click. Only the click publishes anything.
 */

export type ShareAnswer = {
  text?: string;
  data?: Record<string, unknown>;
  refused?: "invalid" | "refused";
};

export type TaskShare = {
  items(): Promise<ShareAnswer>;
  check(input: { folder: string; meantPublic: readonly string[] }): Promise<ShareAnswer>;
  draft(input: DraftInput): Promise<ShareAnswer>;
  withdraw(input: { id: string }): Promise<ShareAnswer>;
  status(input: { id?: string }): Promise<ShareAnswer>;
  finish(): Promise<ShareAnswer>;
};

/** A share kept on a task, and where the click left it. */
export type HeldShare = {
  ask: { id: string; share?: ShareAskFacts; sentAt?: number; outcome?: WriteAskOutcome };
  stopped: boolean;
  running: boolean;
};

export type ShareHost = Omit<DraftHost, "github"> & {
  /** The github.com sign-in's own calls; absent while no account is signed in. */
  github: () => ShareGitHub | undefined;
  /** That sign-in's login, which a share makes public on purpose; read from the app's record, never GitHub. */
  login: () => string | undefined;
  /** The panels and runbooks in the person's own workspace, with their folders. */
  items: () => Promise<(ShareItem & { name: string; folder: string })[]>;
  /** The app's own folder for one task's drafts. */
  root: (taskId: string) => string;
  /** The app's copy of a picture, as a card names it; undefined for one it cannot draw. */
  keepPicture: (taskId: string, file: string) => string | undefined;
  /** Keeps the share for the captain's click; answers the ask's id. */
  keep: (taskId: string, share: ShareAskFacts) => string;
  shareOf: (taskId: string) => HeldShare | undefined;
  finish: (taskId: string) => Promise<{ outcome: WriteAskOutcome; answer?: string } | undefined>;
};

const FENCE_BYTES = 8;

// i18n-exempt: the share command's answers are read by a crewmate, in English
const SAY = {
  folder: "Name the folder by its full path with --folder.",
  signIn: `No GitHub account is signed in, and a share is published from the captain's own. Ask on a card with one action whose effect is {"kind":"open","target":"projects","sign_in":"github.com"} beside a Not now, then run this again once they signed in.`,
  blocked: (lines: readonly string[]) =>
    ["Not ready to share. Nothing was kept or sent.", ...lines.map((line) => `- ${line}`)].join(
      "\n",
    ),
  kept: (ask: string, agreement: boolean) =>
    `Kept for the captain's click; nothing has left this computer. Emit your card with one action whose effect is {"kind":"request_write","ask":"${ask}"} and no label, beside your own Not now. The app draws the account, the repository, the listing and every file under your words${agreement ? ", and asks for the contributor agreement with one tick" : ""}, so repeat none of it.`,
  none: "This task has no share, and no --id was given.",
  unsent: "Waiting for the captain's click on your card. Nothing has been sent.",
  running: "The app is publishing it now.",
  stopped: (why: string) =>
    `It stopped partway after the captain's click: ${why} Run ${SHARE_COMMAND} finish; it makes nothing twice and needs no new click.`,
  notSent: (why: string) => `Not published: ${why} Draft it again and show its new card to go on.`,
  noPull: "GitHub shows no pull request for this listing.",
  listed: "It is live: anyone can add it from the app.",
  takenBack: "It is taken back: nobody can add it from the app any more.",
  waiting: "The registry has not answered yet. Check again later.",
  closed: "The pull request was closed without being listed.",
  nothingToFinish: "This task has no share that stopped partway.",
};

const invalid = (text: string): ShareAnswer => ({ text, refused: "invalid" });
const refuse = (text: string): ShareAnswer => ({ text, refused: "refused" });

/** Every file the card draws as a picture gets the app's own copy of it now. */
function withPictures(share: ShareAskFacts, keep: (file: string) => string | undefined) {
  if (!share.files) return share;
  const files = share.files.map((file) => {
    if (!/\.(?:png|jpe?g|webp)$/i.test(file.path)) return file;
    const picture = keep(join(share.dir, "files", share.listing.id, file.path));
    if (!picture) throw new Error(`${file.path} could not be read as a picture.`);
    return { ...file, picture };
  });
  return { ...share, files };
}

export function taskShare(host: ShareHost, taskId: string): TaskShare {
  const root = () => host.root(taskId);

  const keep = (drafted: Awaited<ReturnType<typeof draftShare>>): ShareAnswer => {
    if ("refusals" in drafted) return refuse(SAY.blocked(refusalLines(drafted.refusals)));
    const share = withPictures(drafted.share, (file) => host.keepPicture(taskId, file));
    const ask = host.keep(taskId, share);
    // i18n-exempt: served to the crewmate as the share command's answer
    return {
      data: {
        ask,
        listing: listingFacts(share.listing),
        account: share.login,
        ...(share.repository
          ? {
              repository: `${share.login}/${share.repository.name}`,
              repositoryIs: share.repository.creates ? "made by the click" : "already there",
            }
          : {}),
        ...(share.files
          ? {
              files: share.files.map((file) => ({
                path: file.path,
                bytes: file.bytes,
                change: file.change,
              })),
            }
          : {}),
        ...(share.removed ? { removed: share.removed } : {}),
        ...(share.meantPublic ? { meantPublic: share.meantPublic } : {}),
        note: SAY.kept(ask, share.agreement !== undefined),
      },
    };
  };

  const pullFacts = async (github: ShareGitHub, id: string): Promise<ShareAnswer> => {
    const account = await github.account();
    const [pull] = await github.pulls(host.registry, account.login, listingBranch(id));
    if (!pull) return { data: { state: "none", note: SAY.noPull } };
    const said = (await github.comments(host.registry, pull.number)).filter(({ author, body }) =>
      isRegistryComment({ user: author, body }),
    );
    const words = said.at(-1)?.body;
    const back = pull.title === `Take back ${id}`;
    const state = pull.merged ? "listed" : pull.state === "open" ? "waiting" : "closed";
    // i18n-exempt: served to the crewmate as the share command's answer
    return {
      data: {
        state: back && pull.merged ? "taken back" : state,
        pull: pull.number,
        url: pull.url,
        note: pull.merged
          ? back
            ? SAY.takenBack
            : SAY.listed
          : pull.state === "open"
            ? SAY.waiting
            : SAY.closed,
        ...(words
          ? {
              registrySaid: fencedAnswer(words, {
                label: "registry",
                value: randomBytes(FENCE_BYTES).toString("hex"),
                at: host.now(),
              }),
            }
          : {}),
      },
    };
  };

  return {
    items: async () => ({ data: { items: await host.items() } }),

    check: async ({ folder, meantPublic }) => {
      if (!isAbsolute(folder)) return invalid(SAY.folder);
      const dir = join(root(), randomUUID());
      try {
        const name = basename(resolve(folder));
        const files = join(dir, name);
        await copyPlainTree(resolve(folder), files);
        const verdict = await checkShare({ folder: files }, files, {
          builtinRunbooksDir: host.builtinRunbooksDir,
          held: host.held,
          login: host.login(),
          meantPublic,
          words: name,
        });
        if (!verdict.pass) return refuse(SAY.blocked(refusalLines(verdict.refusals)));
        const { kind, id, version } = verdict;
        return {
          data: {
            ready: true,
            kind,
            id,
            version,
            files: verdict.files.map(({ path, bytes }) => ({ path, bytes: bytes.length })),
          },
        };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },

    draft: async (input) => {
      if (!isAbsolute(input.folder)) return invalid(SAY.folder);
      const github = host.github();
      if (!github) return refuse(SAY.signIn);
      return keep(await draftShare(root(), input, { ...host, github }));
    },

    withdraw: async ({ id }) => {
      const github = host.github();
      if (!github) return refuse(SAY.signIn);
      return keep(await draftWithdrawal(root(), id, { ...host, github }));
    },

    status: async ({ id }) => {
      const held = host.shareOf(taskId);
      const share = held?.ask.share;
      if (held && share && (id === undefined || id === share.listing.id)) {
        const { ask, running, stopped } = held;
        if (running) return { data: { state: "publishing", note: SAY.running } };
        if (stopped) {
          // i18n-exempt: served to the crewmate as the share command's answer
          const why = ask.outcome?.kind === "unknown" ? ask.outcome.why : "the app was closed.";
          return { data: { state: "stopped", note: SAY.stopped(why) } };
        }
        // i18n-exempt: served to the crewmate as the share command's answer
        if (ask.sentAt === undefined) return { data: { state: "not sent", note: SAY.unsent } };
        if (ask.outcome?.kind === "refused")
          // i18n-exempt: served to the crewmate as the share command's answer
          return { data: { state: "not sent", note: SAY.notSent(ask.outcome.why) } };
      }
      const about = id ?? share?.listing.id;
      if (!about) return invalid(SAY.none);
      const github = host.github();
      if (!github) return refuse(SAY.signIn);
      return pullFacts(github, about);
    },

    finish: async () => {
      const sent = await host.finish(taskId);
      if (!sent) return refuse(SAY.nothingToFinish);
      const { outcome } = sent;
      if (outcome.kind === "unknown") return refuse(SAY.stopped(outcome.why));
      if (outcome.kind === "refused") return refuse(SAY.notSent(outcome.why));
      return { data: { published: true, ...(sent.answer ? { answer: sent.answer } : {}) } };
    },
  };
}

function listingFacts(listing: DraftListing) {
  const { id, kind, name, description, license } = listing;
  return { id, kind, name, description, license, version: shareVersion(listing) };
}
