import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readMethodTemplates } from "../scripts/intake/draft-check.mjs";
import { isOutside } from "../scripts/intake/outside.mjs";
import {
  avatarData,
  CARD_CELLS,
  cardAlt,
  cardPage,
  creditsPull,
  creditsThankYou,
  drawnCells,
  type Read,
  type ReleaseGit,
  rankContributors,
  readCredits,
  type StableView,
} from "../scripts/release-card.ts";

/**
 * The contributor row on the stable release card (docs/alpha.md, "Announcing a stable"), from the captain's
 * ask: the card shows the GitHub pictures of outside people who reported issues or merged pull requests,
 * ranked by their number of contributions when the list is too long; and from the approved plan's answers:
 * reporters whose issue's work shipped in the stable, up to 30 faces.
 *
 * The fixtures are the GitHub answers and git ancestry the announcement read for 0.8.18 and 0.8.19, trimmed
 * to the fields it reads: an item no step looks at keeps only its number, a comment without a triage mark
 * only its item and time, so every page keeps its real length.
 */

type Fixture = {
  version: string;
  previous: string;
  previousCommitTime: string;
  refs: string[];
  holds: Record<string, string[]>;
  reads: Record<string, unknown>;
};
const fixture = (version: string) =>
  JSON.parse(
    gunzipSync(
      readFileSync(
        join(import.meta.dirname, "fixtures", "release-card", `contributors-v${version}.json.gz`),
      ),
    ).toString("utf8"),
  ) as Fixture;

/** The release records' publication times, as GitHub answers them. */
const PUBLISHED: Record<string, string> = {
  "0.8.17": "2026-12-09T23:10:13Z",
  "0.8.18": "2026-12-12T08:31:50Z",
  "0.8.19": "2026-12-14T23:07:08Z",
};

function recorded(version: string, change: (f: Fixture) => void = () => {}) {
  const f = fixture(version);
  change(f);
  const read: Read = async <T>(path: string) => {
    if (!(path in f.reads)) throw new Error(`no recorded answer for ${path}`);
    return f.reads[path] as T;
  };
  const known = new Set(f.refs);
  const git: ReleaseGit = {
    has: (ref) => known.has(ref),
    holds: (stable, ref) => {
      if (!known.has(ref) || !f.holds[stable])
        throw new Error(`no recorded ancestry for ${stable} and ${ref}`);
      return f.holds[stable].includes(ref);
    },
    commitTime: (stable) => {
      if (stable !== f.previous) throw new Error(`no recorded commit time for ${stable}`);
      return f.previousCommitTime;
    },
  };
  return () =>
    readCredits(f.version, PUBLISHED[f.version]!, f.previous, PUBLISHED[f.previous]!, read, git);
}

describe("who a stable credits", () => {
  // Worked out by hand from the same answers: three outside pull requests whose merge commits 0.8.18 holds
  // and 0.8.17 does not, and the first released thank-you on each outside issue that 0.8.18 credits. The
  // maintainer's 21 batch pull requests in the range, by an account with admin permission, are left out,
  // and so is the thank-you on pull request #391, whose merge 0.8.17 already credits.
  it("credits 0.8.18's 40 outside people, ranked by items, then merged pull requests, then login", async () => {
    const people = rankContributors(await recorded("0.8.18")());
    expect(people.map(({ login, items, pulls }) => [login, items, pulls])).toEqual([
      ["tschuehly", 8, 0],
      ["jtorkkola", 5, 0],
      ["Arobotmaster", 4, 0],
      ["intelligentrascal", 4, 0],
      ["ninjz", 4, 0],
      ["kenfdev", 2, 0],
      ["zachlandes", 2, 0],
      ["AndoNorth", 1, 1],
      ["ben-trainer", 1, 1],
      ["haroarthur", 1, 1],
      ["acklabsio", 1, 0],
      ["adryanmiranda", 1, 0],
      ["albertc71", 1, 0],
      ["ashrithr", 1, 0],
      ["autrera", 1, 0],
      ["baileyjin", 1, 0],
      ["benitotrm", 1, 0],
      ["clydefrogtech", 1, 0],
      ["coygeek", 1, 0],
      ["CruxLabs-Org", 1, 0],
      ["darrentmorgan", 1, 0],
      ["davekilleen", 1, 0],
      ["DeepFlowCoder", 1, 0],
      ["haohuanghh", 1, 0],
      ["hrbuilds", 1, 0],
      ["insidejob18", 1, 0],
      ["KevinWuWon", 1, 0],
      ["kiatng", 1, 0],
      ["lakshyads", 1, 0],
      ["LuisGzz13", 1, 0],
      ["MarcinSzostak", 1, 0],
      ["MaxMoldmann", 1, 0],
      ["mremond", 1, 0],
      ["SaschaGschwind", 1, 0],
      ["smyrski", 1, 0],
      ["spaykit", 1, 0],
      ["tndvjd", 1, 0],
      ["trillium", 1, 0],
      ["Watts-Blake", 1, 0],
      ["yahiaelmasry", 1, 0],
    ]);
  });

  // Worked out by hand from 0.8.19's answers: one outside pull request, and eight issues whose first released
  // thank-you names a 0.8.19 alpha. Issue #1160's thank-you names 0.8.18-alpha.167, which 0.8.18 holds, but was
  // posted on 2026-12-14, after 0.8.18's publication, so it lands on 0.8.19's card.
  it("credits 0.8.19's outside items, a late thank-you for 0.8.18's work included", async () => {
    const credits = await recorded("0.8.19")();
    expect(credits.map(({ kind, number, login }) => [kind, number, login])).toEqual([
      ["pull", 1206, "mielientiev"],
      ["issue", 1144, "Arobotmaster"],
      ["issue", 1145, "Arobotmaster"],
      ["issue", 1148, "lakshyads"],
      ["issue", 1160, "Kuljeet1309"],
      ["issue", 1162, "Kuljeet1309"],
      ["issue", 1168, "danielperezecon"],
      ["issue", 1171, "sahilsingh-infra"],
      ["issue", 1377, "markgray-ui"],
      ["issue", 1379, "ysgdepaula"],
    ]);
  });

  // A pull request merged after the job's checkout has a merge commit the clone lacks, and a bot's has no
  // permission answer worth reading; neither can be credited, so neither may stop the card.
  it("skips a merge commit the clone lacks and a bot's pull request without stopping", async () => {
    const people = await recorded("0.8.18")();
    const merged = { merged_at: "2026-12-11T00:00:00Z", updated_at: "2026-12-11T00:00:00Z" };
    const more = await recorded("0.8.18", (f) => {
      const first = f.reads[
        "/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1"
      ] as object[];
      first.unshift(
        {
          ...merged,
          number: 9001,
          merge_commit_sha: "f".repeat(40),
          user: { login: "late-merger", type: "User" },
        },
        {
          ...merged,
          number: 9002,
          merge_commit_sha: f.holds["0.8.18"]!.find(
            (ref) => !ref.startsWith("refs/") && !f.holds["0.8.17"]!.includes(ref),
          ),
          user: { login: "renovate[bot]", type: "Bot" },
        },
      );
    })();
    expect(more).toEqual(people);
  });

  // GitHub's own workflow sends the thank-yous now (docs/outside-intake.md, "Thanked on GitHub"), so the
  // same thank-yous credit the same people when its account posted them; another bot's credit nobody.
  it("credits a thank-you the project's workflow posted, and none from another bot", async () => {
    const sentBy = (login: string) =>
      recorded("0.8.19", (f) => {
        for (const [path, comments] of Object.entries(f.reads))
          if (path.includes("/comments?"))
            for (const comment of comments as { body?: string; user?: object }[])
              if (comment.body?.includes("disposition=released"))
                Object.assign(comment, {
                  user: { login, type: "Bot" },
                  body: `${readMethodTemplates().crewmateLine}\n\n${comment.body}`,
                });
      })();
    const people = await recorded("0.8.19")();
    expect(await sentBy("github-actions[bot]")).toEqual(people);
    expect(await sentBy("other-app[bot]")).toEqual(people.filter(({ kind }) => kind === "pull"));
  });

  it("puts each item of 0.8.18 and 0.8.19 on one card only", async () => {
    const [older, newer] = await Promise.all([recorded("0.8.18")(), recorded("0.8.19")()]);
    const numbers = (credits: typeof older) => new Set(credits.map(({ number }) => number));
    expect([...numbers(older)].filter((number) => numbers(newer).has(number))).toEqual([]);
  });

  it("stops when a GitHub read fails, rather than drawing a shorter list", async () => {
    const f = fixture("0.8.18");
    const read: Read = async (path) => {
      if (path.startsWith("/issues/comments?")) throw new Error(`GET ${path} answered 502.`);
      return f.reads[path] as never;
    };
    const git: ReleaseGit = {
      has: () => true,
      holds: (stable, ref) => f.holds[stable]!.includes(ref),
      commitTime: () => f.previousCommitTime,
    };
    await expect(
      readCredits("0.8.18", PUBLISHED["0.8.18"]!, "0.8.17", PUBLISHED["0.8.17"]!, read, git),
    ).rejects.toThrow("answered 502");
  });

  // The collaborator permission answers GitHub gave for dependabot, an outside reporter and the maintainer.
  it.each([
    [{ user: { login: "dependabot[bot]", type: "Bot" } }, "none", false],
    [{ user: { login: "ysgdepaula", type: "User" } }, "read", true],
    [{ user: { login: "kunchenguid", type: "User" } }, "admin", false],
  ])("counts %j with permission %s as outside: %s", (account, permission, outside) => {
    expect(isOutside(account, permission)).toBe(outside);
  });
});

/**
 * Formal verification, bounded check: every outside contribution whose work a later stable holds, and
 * whose thank-you came no later than that stable's publication, is credited on exactly one stable's card:
 * the first stable, in order, that holds the work and was published no earlier than its thank-you.
 * Bound: up to five releases in a row, any of the last four a stable (the first is the base every chain
 * starts from), every stable published up to three steps after its release was cut, so later alphas can
 * come out before it, and every thank-you naming any release at every step from its publication on.
 */
describe("each contribution lands on one stable's card", () => {
  type History = { stables: number[]; delays: number[] };
  const RELEASES = 5;
  function* histories(): Generator<History> {
    for (let mask = 0; mask < 1 << (RELEASES - 1); mask++) {
      const stables = [
        0,
        ...Array.from({ length: RELEASES - 1 }, (_, i) => i + 1).filter(
          (i) => mask & (1 << (i - 1)),
        ),
      ];
      const count = stables.length;
      for (let code = 0; code < 4 ** count; code++) {
        const delays = stables.map((_, i) => Math.floor(code / 4 ** i) % 4);
        const published = stables.map((release, i) => 2 * release + delays[i]!);
        if (published.every((at, i) => i === 0 || at > published[i - 1]!))
          yield { stables, delays };
      }
    }
  }
  const time = (step: number) => new Date(Date.UTC(2026, 11, 1) + step * 3_600_000).toISOString();
  const view = (history: History, i: number): StableView => ({
    publishedAt: time(2 * history.stables[i]! + history.delays[i]!),
    holds: (ref) => Number(ref.slice(1)) <= history.stables[i]!,
  });

  it("credits every thank-you on the first stable that holds it and came out no earlier", () => {
    let cases = 0;
    for (const history of histories())
      for (let release = 0; release < RELEASES; release++)
        for (let step = 2 * release; step <= 2 * RELEASES + 4; step++) {
          const thanks = { release: `r${release}`, at: time(step) };
          const cards = history.stables
            .slice(1)
            .flatMap((_, i) =>
              creditsThankYou(thanks, view(history, i + 1), view(history, i)) ? [i + 1] : [],
            );
          const expected = history.stables.findIndex(
            (stable, i) => stable >= release && 2 * stable + history.delays[i]! >= step,
          );
          expect(cards).toEqual(expected > 0 ? [expected] : []);
          cases++;
        }
    // 1,351 histories, each with 55 release and step pairs.
    expect(cases).toBe(74_305);
  });

  it("credits every merged pull request on the first stable that holds its merge", () => {
    let cases = 0;
    for (const history of histories())
      for (let merged = 0; merged < RELEASES; merged++) {
        const cards = history.stables
          .slice(1)
          .flatMap((_, i) =>
            creditsPull(`r${merged}`, view(history, i + 1), view(history, i)) ? [i + 1] : [],
          );
        const expected = history.stables.findIndex((stable) => stable >= merged);
        expect(cards).toEqual(expected > 0 ? [expected] : []);
        cases++;
      }
    expect(cases).toBe(1_351 * RELEASES);
  });
});

describe("the row on the card", () => {
  const people = (count: number) =>
    rankContributors(
      Array.from({ length: count }, (_, i) => ({
        kind: "issue" as const,
        number: i + 1,
        login: `p${i}`,
        avatarUrl: "",
      })),
    );

  it("draws everyone up to 30 and otherwise 29 faces and a cell for the rest", () => {
    expect(drawnCells(people(CARD_CELLS))).toMatchObject({ more: 0 });
    expect(drawnCells(people(CARD_CELLS)).shown).toHaveLength(30);
    expect(drawnCells(people(40)).shown).toHaveLength(29);
    expect(drawnCells(people(40)).more).toBe(11);
  });

  it("names 0.8.18's drawn logins in the alt text after today's line", async () => {
    const { shown, more } = drawnCells(rankContributors(await recorded("0.8.18")()));
    expect(
      cardAlt(
        "0.8.18",
        293,
        "3 days since 0.8.17",
        40,
        shown.map(({ login }) => login),
        more,
      ),
    ).toBe(
      "Infinitary 0.8.18: 293 changes shipped, 3 days since 0.8.17. Thanks to 40 contributors: tschuehly, jtorkkola, " +
        "Arobotmaster, intelligentrascal, ninjz, kenfdev, zachlandes, AndoNorth, ben-trainer, haroarthur, acklabsio, " +
        "adryanmiranda, albertc71, ashrithr, autrera, baileyjin, benitotrm, clydefrogtech, coygeek, CruxLabs-Org, " +
        "darrentmorgan, davekilleen, DeepFlowCoder, haohuanghh, hrbuilds, insidejob18, KevinWuWon, kiatng, lakshyads, and 11 more.",
    );
  });

  // GitHub logins run up to 39 characters, so 29 of them overflow X's 1,000-character alt text.
  it("keeps the alt text within 1,000 characters by naming fewer logins", () => {
    const logins = Array.from(
      { length: 29 },
      (_, i) => `${String(i).padStart(2, "0")}${"x".repeat(37)}`,
    );
    const alt = cardAlt("0.8.18", 293, "3 days since 0.8.17", 40, logins, 11);
    expect(alt.length).toBeLessThanOrEqual(1000);
    // 21 logins of 41 characters fit; the other 8 drawn and the 11 undrawn are counted.
    expect(alt).toMatch(/: 00x{37}, .*, 20x{37}, and 19 more\.$/);
  });

  it("keeps today's card when no one outside contributed", () => {
    expect(cardAlt("0.8.19", 237, "2 days since 0.8.18", 0, [], 0)).toBe(
      "Infinitary 0.8.19: 237 changes shipped, 2 days since 0.8.18",
    );
    const page = cardPage("0.8.19", 237, "2 days since 0.8.18", 0, [], 0, () => "");
    expect(page).not.toContain("<section>");
    expect(page).toContain("strong{font-size:352px");
  });

  it("draws a login's first letter where its picture could not be fetched", async () => {
    const png = readFileSync(join(import.meta.dirname, "..", "packaging/build/icon.png"));
    const answers: Record<string, Response> = {
      "https://avatars.githubusercontent.com/u/1?v=4&s=124": new Response(png),
      "https://avatars.githubusercontent.com/u/2?v=4&s=124": new Response("Not Found", {
        status: 404,
      }),
      "https://avatars.githubusercontent.com/u/3?v=4&s=124": new Response("<html>"),
    };
    const fetch = async (url: string) => answers[url] ?? Response.error();
    const avatars = await Promise.all(
      [1, 2, 3].map((id) => avatarData(`https://avatars.githubusercontent.com/u/${id}?v=4`, fetch)),
    );
    expect(avatars.map((avatar) => avatar?.slice(0, 22) ?? null)).toEqual([
      "data:image/png;base64,",
      null,
      null,
    ]);
    const page = cardPage(
      "0.8.19",
      237,
      "2 days since 0.8.18",
      1,
      [{ login: "ysgdepaula", avatar: null }],
      0,
      () => "",
    );
    expect(page).toContain('<span class="cell">Y</span>');
    expect(page).not.toMatch(/src="https?:/);
  });
});
