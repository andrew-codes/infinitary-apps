import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { KEY_FORMATS } from "./keyFormats";
import { FRAME_PRIVATE_FINDER } from "./plugins/framePrivateScript";
import { ON_SCREEN_HINT, onScreenDetails, PrivateDetailFinder } from "./privateDetails";

/**
 * The Share panel finds private details in a card's words and hides them (docs/card-links.md, "The Share panel"). Code
 * and style rules are not addresses, and a path that ends a sentence keeps the sentence's period out of it, so hiding
 * it never takes words the card needs (review of the share panel change).
 */

const finder = new PrivateDetailFinder(["Studio Mac"]);
const found = (text: string) => finder.find(text).map(({ kind, text }) => [kind, text]);

describe("private details in a card's words", () => {
  it.each([
    "Read it with std::fs and build it with Vec::new.",
    "Call self::create from the module.",
    "Call codec::b64 to read the token.",
    ".card::after { content: ''; } a::before { color: red; }",
  ])("finds no network address in code or a style rule: %s", (text) => {
    expect(found(text)).toEqual([]);
  });

  it("still finds IPv6 addresses that stand apart", () => {
    expect(found("The relay answered on fe80::1 and on 2001:db8:85a3:0:0:8a2e:370:7334.")).toEqual([
      ["address", "fe80::1"],
      ["address", "2001:db8:85a3:0:0:8a2e:370:7334"],
    ]);
  });

  it("leaves a sentence's last period or comma out of a path", () => {
    expect(
      found(
        "The log is in /Users/sam/Library/Logs/build.log. The copy is at ~/notes/plan.md, and C:\\Users\\sam\\plan.txt.",
      ),
    ).toEqual([
      ["path", "/Users/sam/Library/Logs/build.log"],
      ["path", "~/notes/plan.md"],
      ["path", "C:\\Users\\sam\\plan.txt"],
    ]);
    expect(found("Open file:///Users/sam/plan.md.")).toEqual([
      ["path", "file:///Users/sam/plan.md"],
    ]);
  });

  /**
   * The ask: "a path whose folder holds a character such as = or (, a computer's name cut by a path, and a local
   * network name holding a key's form are each hidden whole". Its four examples, then folder names from real cards.
   */
  it.each([
    ["path", "~/keys/a=b/notes.md"],
    ["path", "~/Projects/shop (old)/sam/notes.md"],
    ["path", "/Volumes/Studio Mac"],
    ["address", "studio.xai-lab.local"],
    ["path", "~/keys/ATATT3xFf=Tq9wE8/notes.md"],
    ["path", "C:\\Program Files (x86)\\Shop\\sam\\notes.md"],
    ["path", "~/Library/Application\\ Support/shop/run.log"],
    ["path", "~/Library/Caches/…/shop-v2.zip"],
    ["path", "/Users/sam/runners/*/logs/{first,second}.log"],
    ["path", "/private/tmp/shop-build/node_modules/print@1.62.1_patch_hash=2252/print"],
    ["path", "~/Projects/shop (old)/"],
    ["path", "C:/Program\\ Files/Git/notes.md"],
    ["path", "/Volumes/Backups of Sam’s Mac/notes.md"],
  ])("finds a %s whole: %s", (kind, detail) => {
    expect(found(`It is at ${detail}, as before.`)).toEqual([[kind, detail]]);
    expect(found(`(${detail})`)).toEqual([[kind, detail]]);
  });

  // The ask's open question: which characters a path may hold "without taking ordinary words after it, such as a
  // closing bracket or a second sentence". Shapes from real cards.
  it.each([
    ["Copy ~/shop, then read docs/plan.md.", ["~/shop"]],
    ["Copy ~/shop (see docs/plan.md).", ["~/shop"]],
    ["(It is in ~/shop) and in docs/plan.md.", ["~/shop"]],
    ["It moved from ~/shop → src/shop.", ["~/shop"]],
    ["Run cd ~/shop && node scripts/build.ts.", ["~/shop"]],
    ["Read ~/shop's plan.", ["~/shop"]],
    ["Open **~/shop/plan.md**:42.", ["~/shop/plan.md"]],
    ["Move ~/a.md,~/b.md (or /Users/sam/c.md).", ["~/a.md", "~/b.md", "/Users/sam/c.md"]],
    ["node ~/run.js --in=/tmp/a --out=~/b/c", ["~/run.js", "/tmp/a", "~/b/c"]],
    ["Set C:\\shop\\a;C:\\shop\\b.", ["C:\\shop\\a", "C:\\shop\\b"]],
    ["(Open file:///Users/sam/plan.md)", ["file:///Users/sam/plan.md"]],
    ["Call f(x)/g(x)/h(x) or match /[a-z]+/g at 20°/s and 14°/s.", []],
    ["Copy C:\\shop and docs/plan.md.", ["C:\\shop"]],
    [String.raw`Copy C:\\n\\notes.md.`, [String.raw`C:\\n\\notes.md`]],
    ["Copy C:/, C:/shop and d:/shop.", ["C:/", "C:/shop", "d:/shop"]],
    ["Move C:/a.md,C:/b.md", ["C:/a.md", "C:/b.md"]],
    ["Run icacls C:\\shop /grant sam:F.", ["C:\\shop"]],
    ["docker run -v ~/data:/data/in:ro -v $PWD:/pkg", ["~/data", "/data/in"]],
    ["Open https://example.com/open:/Users/sam/plan.md", ["/Users/sam/plan.md"]],
    ["// see docs/plan.md, then <!DOCTYPE plist PUBLIC -//Apple//DTD PLIST 1.0//EN>", []],
    // Code: a script's patterns, the signs JSON escapes and a file's checksum, which hold a path's or a share's signs.
    ["const look = { dark:/night/.test(name), day:/noon/i.exec(name), t:/^a/, u:/[b-d]/g };", []],
    [String.raw`{"find":"\\bshop\\b","say":"It reads on time\\.\\n\\n## What changed\\n"}`, []],
    ["integrity: sha384-//q1fpsb/VvfP67 or data +//hT49/oqkL", []],
    [
      String.raw`part.match(/\/org\/desktop\/secrets\/[^']+/g); /^\/api\/orders\/(\d+)$/.test(path)`,
      [],
    ],
  ])("ends a path before the words after it: %s", (text, paths) => {
    expect(found(text)).toEqual(paths.map((path) => ["path", path]));
  });

  // The ask: "a file path right after a terminal's color code, and one whose slashes JSON writes as \/, are hidden
  // whole". Lines from real cards: a test run's heading, the same log's stack trace and a program's arguments in JSON;
  // and a search's match, colored inside a path.
  it.each([
    [
      "\x1b[36mv4.1.10 \x1b[39m\x1b[90m/Users/sam/Application Support/shop\x1b[39m\n\n \x1b[32m✓\x1b[39m src/a.test.ts",
      ["/Users/sam/Application Support/shop"],
    ],
    [
      "at run (\x1b[90mfile:///Users/sam/shop/\x1b[39mnode_modules/\x1b[4m@vitest/runner\x1b[24m/dist/run.js:19:20\x1b[90m)\x1b[39m",
      [
        "file:///Users/sam/shop/\x1b[39mnode_modules/\x1b[4m@vitest/runner\x1b[24m/dist/run.js:19:20",
      ],
    ],
    ["2:cd /\x1b[1;31mUsers\x1b[0m/sam/shop", ["/\x1b[1;31mUsers\x1b[0m/sam/shop"]],
    [
      String.raw`["\/Users\/sam\/shop\/Electron.app\/Contents","--open","https:\/\/example.com\/photos\/new"]`,
      [String.raw`\/Users\/sam\/shop\/Electron.app\/Contents`],
    ],
  ])("finds a path in program output whole: %j", (text, paths) => {
    expect(found(text)).toEqual(paths.map((path) => ["path", path]));
  });
});

/** What a card's page finds in `text`, by the bridge's own script. */
const inPage = new Function(`${FRAME_PRIVATE_FINDER} return privateDetails;`)() as (
  text: string,
) => ReturnType<typeof onScreenDetails>;

/**
 * The screen hides emails, numbered network addresses and keys, and only those (docs/private-details.md): the
 * captain's words were "only information that when exposed can be used to affect the user. like email, ip address,
 * keys etc. user’s first name, local machine names, user name etc are fine".
 */
const onScreen = (text: string) => onScreenDetails(text).map(({ kind, text }) => [kind, text]);

describe("details hidden on screen", () => {
  it("hides emails, numbered addresses and keys", () => {
    expect(
      onScreen(
        "Write to sam.rivera@example.com from 192.168.1.20 or fd7a:115c:a1e0::1, signed with sk-ant-api03-Zq8rT2vW9xYb4NcLm7Pd.",
      ),
    ).toEqual([
      ["email", "sam.rivera@example.com"],
      ["address", "192.168.1.20"],
      ["address", "fd7a:115c:a1e0::1"],
      ["key", "sk-ant-api03-Zq8rT2vW9xYb4NcLm7Pd"],
    ]);
  });

  it.each([
    "Sam’s MacBook Pro answered.",
    "Connect to sam@studio-mac.local on port 22.",
    "Connect to sam@studio-mac.local.",
    "Open studio-mac.local or nas.lan.",
    "The draft sits in ~/Projects/studio-site and /Users/sam/notes.md.",
    "Version 1.4.2 shipped at 09:05 and 10:30:12.",
    "Read it with std::fs.",
    String.raw`Run [ask-every-crew-member] in C:\\notes\\risk-assessment-tools, then "\nstd::fs".`,
  ])("leaves names, computers, paths, versions and times drawn: %s", (text) => {
    expect(onScreen(text)).toEqual([]);
  });

  it("hides an IPv6 address that a colon follows", () => {
    expect(onScreen("It answered on fd7a:115c:a1e0::1: then stopped.")).toEqual([
      ["address", "fd7a:115c:a1e0::1"],
    ]);
  });

  it("hides an IPv6 address one colon after a word, and an IPv4 address with a leading zero", () => {
    expect(onScreen("It said addr:fe80::1, host:2001:db8::1 and 192.168.01.20.")).toEqual([
      ["address", "fe80::1"],
      ["address", "2001:db8::1"],
      ["address", "192.168.01.20"],
    ]);
  });

  /** One made-up sample in each key format the app knows; the record's type fails the typecheck for a format added without one. */
  const KEY_SAMPLES: Record<keyof typeof KEY_FORMATS, string> = {
    anthropic: "sk-ant-api03-Zq8rT2vW9xYb4NcLm7Pd",
    openai: "sk-proj-Hd72kLq9Wm3xT5vB",
    xai: "xai-Lm4Pq8Rt2Vw6Yz0Bc3Df",
    github: "ghr_A1b2C3d4E5f6G7h8I9j0",
    githubPat: "github_pat_11ABCDEFG0aBcDeFgHiJkL",
    // Joined so the repository host's secret scanning does not take this made-up sample for a real token.
    gitlab: ["glpat", "Xy7Zw3Vu9Ts1Rq5Po2Nm"].join("-"),
    atlassian: "ATATT3xFfGF0Tq9wE8rT7yU6iO5p",
    privateKey:
      "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----",
    awsKeyId: "AKIAIOSFODNN7EXAMPLE",
    slack: "xoxp-1234567890-abcdefghij",
    googleClientSecret: "GOCSPX-Ab3dEf6hIj9kLm2nOp5qRs8t",
    googleApiKey: "AIzaSyD4f8Gh2Jk6Lm0Np4Qr8St2Vw6Xy0Za3Bc",
  };

  it.each(Object.entries(KEY_SAMPLES))("hides a %s key", (_name, key) => {
    expect(ON_SCREEN_HINT.test(key)).toBe(true);
    expect(onScreen(`It printed ${key} in the log.`)).toEqual([["key", key]]);
  });

  /**
   * The ask: "A key, a network address or a computer's name right after a terminal's color code, and any private detail
   * right after a line break written as \n, is hidden in a shared card, and keys and addresses there are hidden on
   * screen too."
   *
   * Formal verification, bounded check. The rule: a key in any format the app knows and a network address written as a
   * number, right after a color code or a written line break, are each hidden whole on screen, in the window and in a
   * card's page alike, and in a shared card, where a computer's name is too; nothing beside them is. Every one runs
   * after every form of a code, before its end.
   */
  it("hides a key, an address and a computer's name right after every form of a code", () => {
    const codes = ["\x1b", "\\u001b", "\\u001B", "\\x1b", "\\033", "\\e", "^[", "␛", ""].flatMap(
      (opening) =>
        ["[32m", "[1;4m", "[38;5;12m", `[0m${opening}[90m`].map((code) => [
          opening + code,
          `${opening}[39m`,
        ]),
    );
    for (const [before, after] of [
      ...codes,
      ["\\n", "\\n"],
      ["\\r\\n", "\\r\\n"],
      ["\\t", "\\t"],
      ["\\\\n", "\\\\n"],
    ])
      for (const [kind, detail] of [
        ...Object.values(KEY_SAMPLES).map((key) => ["key", key]),
        ["address", "192.168.1.20"],
        ["address", "fd7a:115c:a1e0::1"],
        ["address", "2001:db8:85a3:0:0:8a2e:370:7334"],
        ["computer", "Studio Mac"],
      ]) {
        const text = `Signed in${before}${detail}${after}Done.`;
        expect(found(text), text).toEqual([[kind, detail]]);
        expect(onScreen(text), text).toEqual(kind === "computer" ? [] : [[kind, detail]]);
        expect(inPage(text), text).toEqual(onScreenDetails(text));
      }
  });

  /**
   * A follow-up to the listing check found that a whole key headed BEGIN PRIVATE KEY, the form cloud consoles and
   * openssl genpkey write, stayed readable while a typed one was hidden. Keys made here, so no file holds one.
   */
  it("hides a whole private key whose header names no type, on screen and in a shared card", () => {
    const pem = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ format: "pem", type: "pkcs8" })
      .toString()
      .trimEnd();
    // A downloaded service account file holds the same key as one JSON string, its line breaks written as \n.
    for (const key of [pem, JSON.stringify(pem).slice(1, -1)]) {
      expect(key).toMatch(/^-----BEGIN PRIVATE KEY-----/);
      expect(onScreen(`It printed ${key} in the log.`)).toEqual([["key", key]]);
      expect(found(`It printed ${key} in the log.`)).toEqual([["key", key]]);
    }
  });

  /**
   * A wide run of the check below found that an email whose name reads as a key kept its domain drawn, as did one
   * whose domain reads as a key. The Share panel never offers to show a key again, so there each stays a key.
   */
  it.each(["xai-team@example.com", "sam@xai-labs.com", "üghu_abc@example.com"])(
    "hides an email holding a key's form whole, on screen and in a shared card: %s",
    (email) => {
      expect(onScreen(`Write to ${email}.`)).toEqual([["email", email]]);
      expect(found(`Write to ${email}.`)).toEqual([["key", email]]);
    },
  );

  it("hides an email inside a path and leaves the rest of the path drawn", () => {
    expect(onScreen("Saved to ~/mail/sam@example.com/inbox")).toEqual([
      ["email", "sam@example.com"],
    ]);
  });
});

/**
 * Formal verification, property test: in any text built from realistic words and planted details, every planted
 * email, numbered address and key lies inside a hidden range, and nothing else is hidden. The planted positions are
 * known from how the text was built, never read back from the code under test. A private key is planted under every
 * header its file may carry, and public keys and certificates, which are no secret, stand among the plain words. An
 * email may hold a key's form in its name or its domain, or follow a private key with nothing between, where the two
 * are one range. A card's page finds the same details as the window, and a shared card hides each planted one whole.
 */
describe("every counted detail lies in a hidden range", () => {
  const SEED = 16015;
  const CASES = 3000;
  function random(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const next = random(SEED);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const run = (alphabet: string, min: number, max: number) => {
    let out = "";
    const length = min + Math.floor(next() * (max - min + 1));
    for (let i = 0; i < length; i++) out += pick([...alphabet]);
    return out;
  };
  const LOWER = "abcdefghijklmnopqrstuvwxyz";
  const ALNUM = `${LOWER}ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`;
  const HEX = "0123456789abcdef";
  const octet = () => String(Math.floor(next() * 256));
  const group = () => run(HEX, 1, 4);
  const keyForm = () =>
    pick([
      () => `xai-${run(LOWER, 1, 8)}`,
      () => `sk-${run(LOWER, 10, 14)}`,
      () => `glpat-${run(LOWER, 1, 8)}`,
      () => `xoxb-${run(LOWER, 1, 8)}`,
    ])();
  const PLANTED: Record<string, () => string> = {
    keyNamedEmail: () =>
      `${pick(["", "ü", "sam.", "é+"])}${pick([keyForm, () => `ghu_${run(ALNUM, 1, 8)}`])()}${pick(["", ".", "_"])}${run(LOWER, 1, 4)}@${run(LOWER, 1, 8)}.${pick(["com", "co.uk"])}`,
    keyDomainEmail: () =>
      `${run(LOWER, 1, 8)}@${pick(["", "ü", "mail."])}${keyForm()}.${pick(["com", "co.uk"])}`,
    emailAfterKey: () =>
      `${PLANTED.privateKey?.()}${run(LOWER, 1, 8)}@${run(LOWER, 1, 8)}.${pick(["com", "io"])}`,
    email: () =>
      `${run(`${LOWER}0123456789éü`, 1, 8)}${pick(["", ".", "+", "_"])}${run(LOWER, 1, 6)}@${run(`${LOWER}ü`, 1, 8)}${pick(["", `-${run(LOWER, 1, 4)}`])}.${pick(["com", "io", "de", "co.uk", "example", "studio"])}`,
    ipv4: () => [octet(), octet(), octet(), octet()].join("."),
    ipv6Full: () => Array.from({ length: 8 }, group).join(":"),
    ipv6Short: () => `${group()}:${group()}::${group()}`,
    anthropic: () => `sk-ant-api03-${run(ALNUM, 12, 40)}`,
    openai: () => `sk-proj-${run(ALNUM, 10, 40)}`,
    github: () => `${pick(["ghp_", "gho_", "ghs_"])}${run(ALNUM, 20, 36)}`,
    aws: () => `AKIA${run("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", 16, 16)}`,
    slack: () => `xoxb-${run(`${ALNUM}`, 10, 30)}`,
    google: () => `AIza${run(ALNUM, 35, 35)}`,
    // Every header a private key file carries, the one naming no type included, with its line breaks as they are or
    // written as \n in a JSON file.
    privateKey: () => {
      const type = pick(["", "RSA ", "EC ", "DSA ", "OPENSSH ", "ENCRYPTED "]);
      const body = Array.from({ length: 1 + Math.floor(next() * 4) }, () =>
        run(`${ALNUM}+/`, 64, 64),
      );
      return [
        `-----BEGIN ${type}PRIVATE KEY-----`,
        ...body,
        `-----END ${type}PRIVATE KEY-----`,
      ].join(pick(["\n", "\r\n", "\\n"]));
    },
  };
  const FILLER = [
    "Sam’s MacBook Pro",
    "sam@studio-mac.local",
    "nas.lan",
    "~/Projects/studio-site",
    "/Users/sam/notes.md",
    "version 1.4.2",
    "at 09:05",
    "std::fs",
    "Kun",
    "the invoice",
    "Zürich",
    "東京",
    "a::before",
    "3.5",
    "port 22",
    "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=\n-----END PUBLIC KEY-----",
    "-----BEGIN CERTIFICATE-----\nMIIBtjCCAVugAwIBAgITBmyf1XSXNmY\n-----END CERTIFICATE-----",
  ];
  const SEPARATORS = [" ", ", ", ". ", " (", ") ", "\n", " <", "> ", ": "];

  it(`holds for ${CASES} texts, seed ${SEED}`, () => {
    for (let round = 0; round < CASES; round++) {
      let text = "";
      const planted: { start: number; end: number; text: string }[] = [];
      const pieces = 1 + Math.floor(next() * 6);
      for (let i = 0; i < pieces; i++) {
        text += pick(SEPARATORS);
        if (next() < 0.5) {
          const detail = pick(Object.values(PLANTED))();
          planted.push({ start: text.length, end: text.length + detail.length, text: detail });
          text += detail;
        } else text += pick(FILLER);
      }
      text += pick(SEPARATORS);
      const details = onScreenDetails(text);
      const hidden = details.map(({ start, end, text }) => ({ start, end, text }));
      expect(hidden, JSON.stringify(text)).toEqual(planted);
      expect(inPage(text), JSON.stringify(text)).toEqual(details);
      const shared = finder.find(text);
      const drawn = planted.filter(
        (detail) => !shared.some(({ start, end }) => start <= detail.start && end >= detail.end),
      );
      expect(drawn, JSON.stringify(text)).toEqual([]);
    }
  });
});
