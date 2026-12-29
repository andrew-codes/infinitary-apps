import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { releaseSlug } from "../scripts/docs-site-whats-new.ts";
import {
  announce,
  CLAIM_PREFIX,
  type Deps,
  limitProblems,
  type Options,
  POSTED_PREFIX,
  type Release,
  readLedger,
  renderMessage,
  type WebhookMessage,
  WHATS_NEW_URL,
} from "../scripts/release-announce.ts";
import { type CardPicture, sinceLine } from "../scripts/release-card.ts";
import { X_API } from "../scripts/x-announcement-auth.ts";
import { fitXText, type XDraft } from "../scripts/x-announcement-draft.ts";
import { connectX } from "../scripts/x-connect.ts";
import { loadYamlFile, type WorkflowStep, workflowValue } from "./helpers/releaseWorkflows";

/**
 * The Discord announcement of each stable (docs/alpha.md, "Announcing a
 * stable"; part 1 of INF-6319's approved plan). Intents: an alpha or a
 * rehearsal posts nothing and a stable posts one message (INF-1104); a second run for a
 * claimed version posts nothing, and a Discord answer that does not say
 * whether the message exists is never retried (SSHH-34, where a
 * list-based announcer posted a release twice). Only the network is stood
 * in for: GitHub's API, the docs site and Discord's webhook. The runs, the
 * release records and the highlights are 0.8.7's and 0.8.7-alpha.31's own.
 */

const FIXTURES = join(import.meta.dirname, "fixtures", "release-announce");
const fixture = <T>(name: string) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as T;
type RunFixture = {
  run: { id: number; run_started_at: string; updated_at: string };
  jobs: string[];
};
const STABLE_RUN = fixture<RunFixture>("release-run-45219209472.json");
const ALPHA_RUN = fixture<RunFixture>("release-run-45177463244.json");
const REHEARSAL_RUN = fixture<RunFixture>("release-run-44898655966.json");
const STABLE = fixture<Release>("release-v0.8.7.json");
const PREVIOUS_STABLE = fixture<Release>("release-v0.8.6.json");
const ALPHA = fixture<Release>("release-v0.8.7-alpha.31.json");
const LEDGER = readLedger(FIXTURES);
const REPOSITORY = "infinitary-labs/infinitary-apps";
const API = "https://api.github.test";
const WEBHOOK = "https://discord.test/api/webhooks/1/secret";
const MAIN_COMMIT = "d21eeb9df1a75fe91cb7d5321bacfc5a81e78353";

type DiscordAnswer = () => Response | Promise<Response>;

/**
 * GitHub, the docs site and Discord as the script reaches them, holding the refs it creates.
 * Main's workflow files have changed since the stable's commit, so GitHub takes a ref on main's
 * newest commit alone, as it answered a run's own token on 2026-12-28.
 */
function network(discord: DiscordAnswer, { claimRule = false } = {}) {
  const refs = new Map<string, string>();
  const annotated = new Map<string, string>();
  const runs = new Map(
    [STABLE_RUN, ALPHA_RUN, REHEARSAL_RUN].map((fixture) => [String(fixture.run.id), fixture]),
  );
  const posts: WebhookMessage[] = [];
  const uploads: { field: string; name: string; type: string; bytes: Buffer }[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch: Deps["fetch"] = async (url, init) => {
    const method = init?.method ?? "GET";
    if (url.startsWith(WEBHOOK)) {
      const body = init?.body;
      if (body instanceof FormData) {
        posts.push(JSON.parse(String(body.get("payload_json"))) as WebhookMessage);
        for (const [field, value] of body.entries())
          if (value instanceof File)
            uploads.push({
              field,
              name: value.name,
              type: value.type,
              bytes: Buffer.from(await value.arrayBuffer()),
            });
      } else posts.push(JSON.parse(String(body)) as WebhookMessage);
      return discord();
    }
    if (url.startsWith("https://docs.getinfinitary.com/whats-new/"))
      return new URL(url).pathname === `/whats-new/${releaseSlug("0.8.7")}/`
        ? new Response("<h1>What's new in 0.8.7</h1>")
        : new Response("<h1>Not found</h1>", { status: 404 });
    const path = url.slice(`${API}/repos/${REPOSITORY}`.length);
    const jobs = /^\/actions\/runs\/(\d+)\/jobs\?/.exec(path);
    if (jobs) {
      const run = runs.get(jobs[1]!)!;
      const page = Number(new URL(url).searchParams.get("page"));
      return json(200, {
        total_count: run.jobs.length,
        jobs: page === 1 ? run.jobs.map((name) => ({ name })) : [],
      });
    }
    const run = /^\/actions\/runs\/(\d+)$/.exec(path);
    if (run) return json(200, runs.get(run[1]!)!.run);
    if (path === "/releases/latest") return json(200, STABLE);
    if (path === `/releases/tags/${STABLE.tag_name}`) return json(200, STABLE);
    if (path === `/releases/tags/${PREVIOUS_STABLE.tag_name}`) return json(200, PREVIOUS_STABLE);
    if (path === `/releases/tags/${ALPHA.tag_name}`) return json(200, ALPHA);
    if (path === "/git/ref/heads/main")
      return json(200, { object: { sha: MAIN_COMMIT, type: "commit" } });
    if (method === "GET" && path.startsWith("/git/ref/")) {
      const ref = `refs/${path.slice("/git/ref/".length)}`;
      return refs.has(ref) ? json(200, { ref, object: { sha: refs.get(ref) } }) : json(404, {});
    }
    if (method === "POST" && path === "/git/refs") {
      const { ref, sha } = JSON.parse(String(init?.body)) as { ref: string; sha: string };
      if (refs.has(ref)) return json(422, { message: "Reference already exists" });
      if (claimRule) return json(422, { message: "Repository rule violations found" });
      if ((annotated.get(sha) ?? sha) !== MAIN_COMMIT)
        return json(403, { message: "Resource not accessible by integration" });
      refs.set(ref, sha);
      return json(201, { ref });
    }
    if (method === "DELETE" && path.startsWith("/git/refs/")) {
      refs.delete(`refs/${path.slice("/git/refs/".length)}`);
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && path === "/git/tags") {
      const sha = "f".repeat(40);
      annotated.set(sha, (JSON.parse(String(init?.body)) as { object: string }).object);
      return json(201, { sha });
    }
    return json(404, { message: `no stand-in for ${method} ${path}` });
  };
  const deps: Deps = {
    fetch,
    sleep: async () => {},
    now: () => 0,
    loadLedger: () => LEDGER,
    log: () => {},
  };
  return { deps, refs, posts, uploads };
}

const options = (more: Partial<Options>): Options => ({
  mode: "normal",
  repository: REPOSITORY,
  apiUrl: API,
  token: "token",
  webhook: WEBHOOK,
  ...more,
});
const afterRun = (fixture: RunFixture) => options({ releaseRun: String(fixture.run.id) });
const created = () => new Response(JSON.stringify({ id: "1442250000000000000" }), { status: 200 });

describe("which release runs post", () => {
  it.each([
    ["an alpha's", ALPHA_RUN],
    ["a stable rehearsal's", REHEARSAL_RUN],
  ] as [string, RunFixture][])("posts nothing after %s release run", async (_, run) => {
    const { deps, refs, posts } = network(created);
    const outcome = await announce(afterRun(run), deps);
    expect(outcome).toMatchObject({ exit: 0, result: "not_stable" });
    expect(posts).toHaveLength(0);
    expect(refs.size).toBe(0);
  });

  it("posts one message after a stable's release run, with its picked highlights and nobody notified", async () => {
    const { deps, refs, posts } = network(created);
    const outcome = await announce(afterRun(STABLE_RUN), deps);
    expect(outcome).toMatchObject({ exit: 0, result: "posted", version: "0.8.7" });
    expect(posts).toHaveLength(1);
    const [post] = posts;
    expect(post!.allowed_mentions).toEqual({ parse: [] });
    const titles = ["feedback-command", "welcome-asks-where", "usage-cost-per-task"].map(
      (id) => LEDGER.get(id)!.title,
    );
    const description = post!.embeds[0]!.description!;
    const at = titles.map((title) => description.indexOf(`**${title}**`));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
    // The captain's ask: link the release's own page, which stays once newer stables push it off What's new.
    const ownPage = `${WHATS_NEW_URL}${releaseSlug("0.8.7")}/`;
    expect(post!.embeds[0]!.url).toBe(ownPage);
    expect(description).toContain(`(${ownPage})`);
    expect(post!.embeds[0]!.image?.url).toBe(
      `https://raw.githubusercontent.com/${REPOSITORY}/v0.8.7/release-notes/pictures/${LEDGER.get("feedback-command")!.picture!.dark}`,
    );
    expect(new Set(refs.keys())).toEqual(
      new Set([`${CLAIM_PREFIX}v0.8.7`, `${POSTED_PREFIX}v0.8.7`]),
    );
  });

  it("renders the stable's message within Discord's limits", () => {
    const highlights = ["feedback-command", "welcome-asks-where", "usage-cost-per-task"].map(
      (id) => LEDGER.get(id)!,
    );
    expect(limitProblems(renderMessage("0.8.7", highlights, REPOSITORY))).toEqual([]);
  });
});

// INF-16007's approved plan, answer discord=second: the release card goes to Discord as a second picture.
describe("the release card on Discord", () => {
  const CARD: CardPicture = {
    name: "release-card.png",
    alt: "Infinitary 0.8.7: 34 changes shipped, 1 day since 0.8.6. Thanks to 1 contributor: ysgdepaula.",
    mime: "image/png",
    bytes: readFileSync(join(import.meta.dirname, "..", "packaging/build/icon.png")),
  };
  const withCard = (more: Partial<Options>) => ({
    ...afterRun(STABLE_RUN),
    card: async () => CARD,
    ...more,
  });

  it("uploads the card under the highlights with its alt text, once, and the marker's digest covers its bytes", async () => {
    const { deps, posts, uploads } = network(created);
    const markers: string[] = [];
    const fetch = deps.fetch;
    deps.fetch = async (url, init) => {
      if (url.endsWith("/git/tags"))
        markers.push((JSON.parse(String(init?.body)) as { message: string }).message);
      return fetch(url, init);
    };
    expect(await announce(withCard({}), deps)).toMatchObject({ exit: 0, result: "posted" });
    expect(posts).toHaveLength(1);
    expect(posts[0]!.embeds.map((embed) => embed.image?.url)).toEqual([
      `https://raw.githubusercontent.com/${REPOSITORY}/v0.8.7/release-notes/pictures/${LEDGER.get("feedback-command")!.picture!.dark}`,
      "attachment://release-card.png",
    ]);
    expect(posts[0]!.attachments).toEqual([
      { id: 0, filename: "release-card.png", description: CARD.alt },
    ]);
    expect(uploads).toEqual([
      { field: "files[0]", name: "release-card.png", type: "image/png", bytes: CARD.bytes },
    ]);
    const digest = createHash("sha256")
      .update(JSON.stringify(posts[0]))
      .update(CARD.bytes)
      .digest("hex");
    expect(markers).toEqual([`Discord message 1442250000000000000\nPayload sha256 ${digest}\n`]);
  });

  it("posts and claims nothing when a GitHub read for the card fails", async () => {
    const { deps, refs, posts } = network(created);
    const card: Options["card"] = async (_version, _at, _releasedAt, read) => {
      await read("/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1");
      return CARD;
    };
    expect(await announce(withCard({ card }), deps)).toMatchObject({
      exit: 1,
      result: "github_error",
    });
    expect(posts).toEqual([]);
    expect(refs.size).toBe(0);
  });
});

describe("one post per version", () => {
  it("posts nothing on a second run for a version already announced", async () => {
    const { deps, posts } = network(created);
    await announce(afterRun(STABLE_RUN), deps);
    const again = await announce(options({ version: "0.8.7" }), deps);
    expect(again).toMatchObject({ exit: 0, result: "already_announced" });
    expect(posts).toHaveLength(1);
  });

  it.each([
    ["a server error", () => new Response("", { status: 503 })],
    [
      "no answer",
      () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      },
    ],
  ] as [string, DiscordAnswer][])(
    "never retries after %s from Discord, until a person replays",
    async (_, answer) => {
      let discord = answer;
      const { deps, refs, posts } = network(() => discord());
      const first = await announce(afterRun(STABLE_RUN), deps);
      expect(first).toMatchObject({ exit: 1, result: "ambiguous" });
      expect(refs.has(`${CLAIM_PREFIX}v0.8.7`)).toBe(true);

      const second = await announce(options({ version: "0.8.7" }), deps);
      expect(second).toMatchObject({ exit: 1, result: "ambiguous" });
      expect(posts).toHaveLength(1);

      discord = created;
      const replay = await announce(options({ mode: "replay", version: "0.8.7" }), deps);
      expect(replay).toMatchObject({ exit: 0, result: "posted" });
      expect(posts).toHaveLength(2);
      expect(refs.has(`${POSTED_PREFIX}v0.8.7`)).toBe(true);
    },
  );

  // The plan's "any other answer" rule: a 422 that is not an existing claim, such as a rule refusing the name, posts nothing.
  it("posts nothing when GitHub refuses the claim for another reason", async () => {
    const { deps, refs, posts } = network(created, { claimRule: true });
    const outcome = await announce(afterRun(STABLE_RUN), deps);
    expect(outcome).toMatchObject({ exit: 1, result: "github_error" });
    expect(posts).toHaveLength(0);
    expect(refs.size).toBe(0);
  });

  it("releases the claim when Discord refuses the post, so a later run posts once", async () => {
    let discord: DiscordAnswer = () => new Response("{}", { status: 400 });
    const { deps, refs, posts } = network(() => discord());
    const refused = await announce(afterRun(STABLE_RUN), deps);
    expect(refused).toMatchObject({ exit: 1, result: "refused" });
    expect(refs.size).toBe(0);

    discord = created;
    const next = await announce(options({ version: "0.8.7" }), deps);
    expect(next).toMatchObject({ exit: 0, result: "posted" });
    expect(posts).toHaveLength(2);
  });
});

// INF-8001, approved every-change count and one X post; the notes come from stable release tags.
describe("the X draft", () => {
  it("shortens the 0.8.8 headline before dropping its three long highlight titles", () => {
    const ids = [
      "tradeoff-chart-on-any-card",
      "computer-updating-not-out-of-reach",
      "reworked-merge-card-return",
    ];
    const titles = ids.map((id) => LEDGER.get(id)!.title);
    const draft = fitXText(
      "0.8.8",
      { previous: "0.8.7", total: 41 },
      titles,
      "https://docs.getinfinitary.com/whats-new/0-8-8/",
    );
    expect(draft).toEqual({
      text: [
        "Infinitary 0.8.8: 41 changes since 0.8.7.",
        titles.map((title) => `– ${title}`).join("\n"),
        "https://docs.getinfinitary.com/whats-new/0-8-8/",
      ].join("\n\n"),
      weight: 267,
    });
  });
  it("uses X URL and joined-emoji weights without treating settings.json as a link", () => {
    const draft = fitXText(
      "0.8.8",
      { previous: "0.8.7", total: 41 },
      ["Open settings.json with 👩‍💻"],
      "https://docs.getinfinitary.com/whats-new/0-8-8/",
    );
    // The approved release post labels its link “Full release notes” when it fits.
    expect(draft.text.split("\n").at(-1)).toBe(
      "Full release notes: https://docs.getinfinitary.com/whats-new/0-8-8/",
    );
    expect(draft.weight).toBe(131);
  });
  // The card's last line reads "N days since <previous stable>" in place of the date, as the captain asked.
  it.each([
    // 0.8.14 and 0.8.15's release records, 45 hours apart from December 3 to 5: a 24-hour count would say 1.
    ["0.8.14", "2026-12-03T23:57:39Z", "2026-12-05T21:07:28Z", "2 days since 0.8.14"],
    // 0.8.11 and 0.8.12's, 11 hours apart from November 26 to 27.
    ["0.8.11", "2026-11-26T22:07:53Z", "2026-11-27T08:59:57Z", "1 day since 0.8.11"],
  ])(
    "counts calendar days from %s to the next stable's release",
    (previous, previousAt, at, line) => {
      expect(sinceLine(previous, previousAt, at)).toBe(line);
    },
  );
});

type XNetworkOptions = { save?: boolean; postStatus?: number; metadata?: unknown };
function xNetwork(settings: XNetworkOptions = {}) {
  const { deps, refs } = network(created);
  const traffic: string[] = [];
  const postBodies: unknown[] = [];
  const metadataBodies: unknown[] = [];
  const markerBodies: unknown[] = [];
  const baseFetch = deps.fetch;
  deps.fetch = async (url, init) => {
    if (url.startsWith(WHATS_NEW_URL)) traffic.push("listing");
    if (url === `${X_API}/2/oauth2/token`) {
      traffic.push("refresh");
      return Response.json({
        access_token: "disposable-access",
        refresh_token: "replacement-grant",
      });
    }
    if (url === `${X_API}/2/media/upload`) {
      traffic.push("upload");
      return Response.json({ data: { id: "1895000000000000000" } }, { status: 201 });
    }
    if (url === `${X_API}/2/media/metadata`) {
      traffic.push("metadata");
      metadataBodies.push(JSON.parse(String(init?.body)));
      return Response.json(settings.metadata ?? { data: { id: "1895000000000000000" } });
    }
    if (url === `${X_API}/2/tweets`) {
      traffic.push("post");
      postBodies.push(JSON.parse(String(init?.body)));
      return settings.postStatus && settings.postStatus >= 400
        ? Response.json({ title: "Request failed" }, { status: settings.postStatus })
        : Response.json({ data: { id: "1442250000000000000" } }, { status: 201 });
    }
    if (url.endsWith("/git/tags") && init?.method === "POST")
      markerBodies.push(JSON.parse(String(init.body)));
    return baseFetch(url, init);
  };
  let preview: XDraft | undefined;
  let since: string | undefined;
  const opts = (mode: Options["mode"] = "normal") =>
    options({
      webhook: undefined,
      version: "0.8.7",
      mode,
      // The stand-in card records only its days line; the X post's pictures stay the lead's hero.
      card: async (_, publishedAt, releasedAt) => {
        since = sinceLine("0.8.6", await releasedAt("0.8.6"), publishedAt);
        return { name: "release-card.png", alt: "", mime: "image/png", bytes: Buffer.alloc(0) };
      },
      x: (version, highlights, card) => ({
        draft: async () => {
          await card();
          const lead = highlights[0]!.picture!;
          const text = fitXText(
            version,
            { previous: "0.8.6", total: 34 },
            highlights.map(({ title }) => title),
            `${WHATS_NEW_URL}0-8-7/`,
          );
          return {
            ...text,
            pictures: [
              {
                mime: "image/webp",
                name: lead.dark!,
                alt: lead.alt!,
                bytes: readFileSync(
                  join(import.meta.dirname, "..", "release-notes/pictures", lead.dark!),
                ),
              },
            ],
          };
        },
        credentials: () => {
          traffic.push("read credentials");
          return {
            id: "disposable-client",
            secret: "disposable-secret",
            refresh: "used-grant",
            writer: "disposable-writer",
          };
        },
        saveGrant: (writer, value) => {
          traffic.push(`save ${value} with ${writer}`);
          return settings.save ?? true;
        },
        preview: (draft) => {
          preview = draft;
        },
      }),
    });
  return {
    deps,
    refs,
    opts,
    traffic,
    postBodies,
    metadataBodies,
    markerBodies,
    preview: () => preview,
    since: () => since,
  };
}

// INF-8001, approved token rotation and per-channel claim. The X media and
// grant boundaries are disposable; release verification uses the existing real 0.8.7 record.
describe("the X announcement", () => {
  it("persists the new grant before media or post, sets alt text, and records a separate posted marker", async () => {
    const { deps, refs, opts, traffic, postBodies, metadataBodies, markerBodies } = xNetwork();
    const outcome = await announce(opts(), deps);
    expect(outcome).toMatchObject({ result: "posted", messageId: "1442250000000000000" });
    expect(traffic).toEqual([
      "read credentials",
      "listing",
      "refresh",
      "save replacement-grant with disposable-writer",
      "upload",
      "metadata",
      "post",
    ]);
    expect(metadataBodies).toEqual([
      {
        id: "1895000000000000000",
        metadata: { alt_text: { text: LEDGER.get("feedback-command")!.picture!.alt } },
      },
    ]);
    expect(postBodies).toEqual([
      {
        text: expect.stringContaining("https://docs.getinfinitary.com/whats-new/0-8-7/"),
        media: { media_ids: ["1895000000000000000"] },
      },
    ]);
    expect(markerBodies).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(
          /^X post 1442250000000000000\nPayload sha256 [a-f0-9]{64}\n$/,
        ),
      }),
    ]);
    expect([...refs.keys()]).toEqual([
      "refs/announcements/x/v0.8.7",
      "refs/announcements/x-posted/v0.8.7",
    ]);
    expect((await announce(opts(), deps)).result).toBe("already_announced");
    expect(postBodies).toHaveLength(1);
  });

  it("claims, uploads and posts nothing when a GitHub read for the card fails", async () => {
    const { deps, refs, opts, traffic, postBodies } = xNetwork();
    const card: Options["card"] = async (_version, _at, _releasedAt, read) => {
      await read("/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1");
      throw new Error("the card read no pull requests");
    };
    expect(await announce({ ...opts(), card }, deps)).toMatchObject({
      exit: 1,
      result: "invalid",
      message: expect.stringContaining("Could not build the X draft"),
    });
    expect(traffic).not.toContain("upload");
    expect(postBodies).toEqual([]);
    expect(refs.size).toBe(0);
  });

  it("does not claim or send media or a post if the grant write fails", async () => {
    const { deps, refs, opts, traffic } = xNetwork({ save: false });
    expect((await announce(opts(), deps)).result).toBe("grant_not_saved");
    expect(traffic).toEqual([
      "read credentials",
      "listing",
      "refresh",
      "save replacement-grant with disposable-writer",
    ]);
    expect(refs.size).toBe(0);
  });

  it.each([
    { data: { id: "1895000000000000000" }, errors: [{ title: "Invalid Request" }] },
    { data: { id: "1895000000000000001" } },
  ])(
    "refuses publication when a 200 does not confirm the uploaded media's alt text: %j",
    async (metadata) => {
      const { deps, refs, opts, postBodies, traffic } = xNetwork({ metadata });
      expect((await announce(opts(), deps)).result).toBe("refused");
      expect(traffic).toContain("metadata");
      expect(postBodies).toEqual([]);
      expect(refs.size).toBe(0);
    },
  );

  it("keeps the claim after an ambiguous answer and only sends again on explicit replay", async () => {
    const settings = { postStatus: 503 };
    const { deps, refs, opts, postBodies } = xNetwork(settings);
    expect((await announce(opts(), deps)).result).toBe("ambiguous");
    expect([...refs.keys()]).toEqual(["refs/announcements/x/v0.8.7"]);
    expect((await announce(opts(), deps)).result).toBe("ambiguous");
    expect(postBodies).toHaveLength(1);
    settings.postStatus = 201;
    expect((await announce(opts("replay"), deps)).result).toBe("posted");
    expect(postBodies).toHaveLength(2);
  });

  // Review decision: a failed replay says nothing about the original attempt.
  it("keeps normal posting blocked when a replay is refused", async () => {
    const settings = { postStatus: 503 };
    const { deps, refs, opts, postBodies } = xNetwork(settings);
    expect((await announce(opts(), deps)).result).toBe("ambiguous");
    settings.postStatus = 403;
    expect(await announce(opts("replay"), deps)).toMatchObject({
      result: "refused",
      message: expect.stringContaining("Check @getinfinitary first"),
    });
    expect([...refs.keys()]).toEqual(["refs/announcements/x/v0.8.7"]);
    settings.postStatus = 201;
    expect((await announce(opts(), deps)).result).toBe("ambiguous");
    expect(postBodies).toHaveLength(2);
  });

  it("previews without reading X credentials or writing a claim", async () => {
    const { deps, refs, opts, traffic, preview } = xNetwork();
    expect((await announce(opts("preview"), deps)).result).toBe("preview");
    expect(preview()?.text).toContain("https://docs.getinfinitary.com/whats-new/0-8-7/");
    expect(traffic).toEqual(["listing"]);
    expect(refs.size).toBe(0);
  });

  // 0.8.6 came out at 9:37 PM on November 22 Pacific time and 0.8.7 at 9:14 AM the next day: one Pacific
  // calendar day apart, though both release records name November 23 in UTC.
  it("counts the card's days from the previous stable's own release record", async () => {
    const { deps, opts, since } = xNetwork();
    expect((await announce(opts("preview"), deps)).result).toBe("preview");
    expect(since()).toBe("1 day since 0.8.6");
  });
});

// INF-8001, approved loopback safeguard and verified account before storing the refresh token.
it.each(["getinfinitary", "another-account"])(
  "checks PKCE state and the X account before saving (%s)",
  async (username) => {
    let consentUrl!: (url: string) => void;
    const consent = new Promise<string>((resolve) => {
      consentUrl = resolve;
    });
    const seen: string[] = [];
    let verifier = "";
    const flow = connectX(
      { id: "disposable-client", secret: "disposable-secret" },
      {
        showConsent: consentUrl,
        http: async (url, init) => {
          seen.push(new URL(url).pathname);
          if (url === `${X_API}/2/oauth2/token`) {
            const form = new URLSearchParams(String(init?.body));
            verifier = form.get("code_verifier") ?? "";
            return Response.json({
              access_token: "disposable-access",
              refresh_token: "disposable-refresh",
            });
          }
          return Response.json({ data: { username } });
        },
        save: (refresh) => {
          seen.push(`save ${refresh}`);
          return true;
        },
      },
      0,
    ).then(
      () => "connected",
      () => "refused",
    );
    const authorize = new URL(await consent);
    const callback = new URL(authorize.searchParams.get("redirect_uri")!);
    callback.search = "code=disposable-code&state=wrong-state";
    expect((await fetch(callback)).status).toBe(400);
    expect(seen).toEqual([]);
    callback.searchParams.set("state", authorize.searchParams.get("state")!);
    const response = await fetch(callback);
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
      authorize.searchParams.get("code_challenge"),
    );
    const rightAccount = username === "getinfinitary";
    expect(await flow).toBe(rightAccount ? "connected" : "refused");
    expect(response.status).toBe(rightAccount ? 200 : 502);
    expect(seen).toEqual([
      "/2/oauth2/token",
      "/2/users/me",
      ...(rightAccount ? ["save disposable-refresh"] : []),
    ]);
  },
);

// INF-8001: automatic stables use both channels; replay and preview stay isolated.
describe("the announcement workflow", () => {
  const workflow = loadYamlFile(".github/workflows/release-announce.yml") as {
    on: { workflow_dispatch: { inputs: { channel: { default: string } } } };
    jobs: Record<string, { if: string; steps: WorkflowStep[] }>;
  };
  const trigger = (eventName: string, ref = "refs/heads/main", conclusion = "success") => ({
    event_name: eventName,
    repository: REPOSITORY,
    actor: "kunchenguid",
    ref,
    event:
      eventName === "workflow_run" ? { workflow_run: { head_branch: "main", conclusion } } : {},
  });
  const selected = (github: ReturnType<typeof trigger>, inputs: Record<string, string>) =>
    Object.entries(workflow.jobs)
      .filter(([, job]) => workflowValue(job.if, { github, inputs }) === true)
      .map(([name]) => name);
  const defaultChannel = workflow.on.workflow_dispatch.inputs.channel.default;
  it("selects both jobs after a successful main release and neither after a failure or from another ref", () => {
    expect(selected(trigger("workflow_run"), {})).toEqual(["announce", "announce-x"]);
    expect(selected(trigger("workflow_run", "refs/heads/main", "failure"), {})).toEqual([]);
    expect(selected(trigger("workflow_run", "refs/heads/other"), {})).toEqual([]);
  });
  it.each([
    ["x", "announce-x"],
    [defaultChannel, "announce"],
  ])("routes replay for %s to %s only", (channel, job) => {
    expect(
      selected(trigger("workflow_dispatch"), { channel, mode: "replay", version: "0.8.13" }),
    ).toEqual([job]);
  });
  // INF-16007's approved plan: the card reads pull requests, issues and their comments, and writes no issue.
  it("reads issues and pull requests and writes only refs", () => {
    const permissions = (
      loadYamlFile(".github/workflows/release-announce.yml") as {
        permissions: Record<string, string>;
      }
    ).permissions;
    expect(permissions).toEqual({
      contents: "write",
      actions: "read",
      issues: "read",
      "pull-requests": "read",
    });
  });
  it("runs X preview with all four X credential values withheld", () => {
    const github = trigger("workflow_dispatch");
    const inputs = { channel: "x", mode: "preview", version: "0.8.13" };
    expect(selected(github, inputs)).toEqual(["announce-x"]);
    const jobs = workflow.jobs["announce-x"]?.steps ?? [];
    const step = jobs.find((candidate) => candidate.env?.MODE);
    const expressions = Object.entries(step?.env ?? {}).filter(([name]) =>
      name.startsWith("INFINITARY_X_"),
    );
    expect(expressions.map(([name]) => name).sort()).toEqual([
      "INFINITARY_X_CLIENT_ID",
      "INFINITARY_X_CLIENT_SECRET",
      "INFINITARY_X_GRANT_WRITER",
      "INFINITARY_X_REFRESH_TOKEN",
    ]);
    const secrets = Object.fromEntries(expressions.map(([name]) => [name, "disposable-secret"]));
    expect(
      expressions.map(([, value]) => workflowValue(value, { github, inputs, secrets })),
    ).toEqual(["", "", "", ""]);
  });
});
