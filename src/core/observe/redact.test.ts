import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { redactDeep, redactObserveText } from "./redact";

/** The same draws on every run, so a property test is as repeatable as any other. */
function seeded(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

describe("redactObserveText", () => {
  it("redacts GitLab access keys without swallowing adjacent prose", () => {
    expect(redactObserveText("before glpat-abc_123-def after")).toBe(
      "before [redacted token] after",
    );
    expect(redactDeep({ reply: "glpat-abc_123-def" })).toEqual({ reply: "[redacted token]" });
  });
  it("replaces provider keys and bearer tokens in place", () => {
    expect(redactObserveText("key sk-ant-api03-SECRETVALUE and done")).toBe(
      "key [redacted api key] and done",
    );
    expect(redactObserveText("Authorization: Bearer abc.def-ghi")).toBe("[redacted credential]");
    expect(redactObserveText("OPENAI_API_KEY=sk-proj-abcdefghij")).toContain("[redacted");
  });

  it("redacts the keys Google issues in place", () => {
    // Invented values, built here so no file holds one whole.
    const clientSecret = ["GOCSPX", "Fixture0Invented0NotAKey0000"].join("-");
    const apiKey = ["AIza", "SyFixture0Invented0NotAKey000000000"].join("");
    expect(redactObserveText(`secret ${clientSecret} and key ${apiKey} done`)).toBe(
      "secret [redacted api key] and key [redacted api key] done",
    );
  });

  it("redacts a whole private key whose header names no type", () => {
    // Made here, so no file holds a key; the header is the one cloud consoles and openssl genpkey write.
    const key = generateKeyPairSync("ed25519")
      .privateKey.export({ format: "pem", type: "pkcs8" })
      .toString()
      .trimEnd();
    expect(key).toMatch(/^-----BEGIN PRIVATE KEY-----/);
    expect(redactObserveText(`before ${key} after`)).toBe("before [redacted key] after");
  });

  /**
   * A follow-up to the key above, seen with a made-up RSA key: after a label with no quotes around the value, only
   * the key's BEGIN line was hidden and its body stayed readable. A key alone and a quoted one were hidden whole.
   */
  it.each([
    ["private_key: ", "[redacted credential]"],
    ["PRIVATE_KEY=", "[redacted credential]"],
    ["Private key:\n", "[redacted credential]"],
    ["signing key:\n\n", "[redacted credential]"],
    ["Here is the key:\n", "Here is the key:\n[redacted key]"],
  ])("redacts every line of a private key after %j", (label, redacted) => {
    const key = generateKeyPairSync("rsa", { modulusLength: 1024 })
      .privateKey.export({ format: "pem", type: "pkcs1" })
      .toString()
      .trimEnd();
    expect(redactObserveText(`port: 631\n${label}${key}\nqueue: front-office`)).toBe(
      `port: 631\n${redacted}\nqueue: front-office`,
    );
  });

  it("redacts complete RFC 6750 bearer tokens through both paths", () => {
    const assigned = redactObserveText("Authorization: Bearer abc~SECRET");
    expect(assigned).toBe("[redacted credential]");
    expect(assigned).not.toContain("abc");
    expect(assigned).not.toContain("SECRET");

    const token = "az.AZ_09+/-~TOKEN==";
    const standalone = redactObserveText(`before Bearer ${token} after`);
    expect(standalone).toBe("before Bearer [redacted] after");
    expect(standalone).not.toContain("az.AZ_09");
    expect(standalone).not.toContain("TOKEN");
    expect(standalone).not.toContain("==");
  });

  it("redacts complete sensitive headers without changing benign mentions", () => {
    const cookie = redactObserveText("Cookie: harmless=1; sessionid=PLANTEDSECRET; later=PAIR");
    expect(cookie).toBe("[redacted credential]");
    expect(cookie).not.toContain("PLANTEDSECRET");
    expect(cookie).not.toContain("later=PAIR");

    const setCookie = redactObserveText("Set-Cookie: a=1; token=PLANTEDSECRET; Path=/");
    expect(setCookie).toBe("[redacted credential]");
    expect(setCookie).not.toContain("PLANTEDSECRET");
    expect(setCookie).not.toContain("Path=/");

    expect(redactObserveText("Authorization: Bearer abc~SECRET")).toBe("[redacted credential]");
    expect(redactObserveText("before session=PLANTEDSECRET after")).toBe(
      "before [redacted credential] after",
    );
    expect(redactObserveText("This session explains cookie handling safely.")).toBe(
      "This session explains cookie handling safely.",
    );
  });

  it("redacts every supported credential assignment spelling", () => {
    const text = redactObserveText(
      "cookie=OPAQUECOOKIE session=OPAQUESESSION private key=OPAQUEONE " +
        "privatekey=OPAQUETWO private_key=OPAQUETHREE",
    );
    expect(text).not.toContain("OPAQUE");
    expect(text.match(/\[redacted credential\]/g)).toHaveLength(5);
  });

  it("redacts the shared credential-name vocabulary without substring matches", () => {
    const assigned = redactObserveText(
      "credential=PLANTED01 credentials=PLANTED02 passphrase=PLANTED03 " +
        "provider_auth=PLANTED04 authentication=PLANTED05 bearer=PLANTED06 " +
        "session_id=PLANTED07 csrf_token=PLANTED08 xsrf-token=PLANTED09 " +
        "secret_key=PLANTED10 access_key=PLANTED11 signing_key=PLANTED12 " +
        "connection_string=PLANTED13 dsn=PLANTED14 personal-access-token=PLANTED15 " +
        "github_pat=PLANTED16 oauth=PLANTED17 jwt=PLANTED18 ssh_key=PLANTED19 " +
        "encryption_key=PLANTED20 service_account_key=PLANTED21 recovery_code=PLANTED22 " +
        "otp=PLANTED23 totp=PLANTED24",
    );
    expect(assigned).not.toContain("PLANTED");
    expect(assigned.match(/\[redacted credential\]/g)).toHaveLength(24);

    const structured = redactDeep({
      credentials: "PLANTEDSTRUCTURED",
      nested: {
        passphrase: "PLANTEDPHRASE",
        provider_auth: "PLANTEDAUTH",
        oauth: "PLANTEDOAUTH",
      },
    });
    expect(JSON.stringify(structured)).not.toContain("PLANTED");
    expect(structured.credentials).toBe("[redacted credential]");

    const boundaries =
      "path=VISIBLE patch=VISIBLE author=VISIBLE authority=VISIBLE compat=VISIBLE oauthable=VISIBLE";
    expect(redactObserveText(boundaries)).toBe(boundaries);
    expect(
      redactDeep({
        path: "VISIBLE",
        patch: "VISIBLE",
        author: "VISIBLE",
        authority: "VISIBLE",
        oauthable: "VISIBLE",
      }),
    ).toEqual({
      path: "VISIBLE",
      patch: "VISIBLE",
      author: "VISIBLE",
      authority: "VISIBLE",
      oauthable: "VISIBLE",
    });

    const prose = "This author discusses auth, oauth, credentials, PAT, paths, and cookies safely.";
    expect(redactObserveText(prose)).toBe(prose);
  });

  it("redacts prefixed, dotted and escaped credential assignments", () => {
    const text = redactObserveText(
      String.raw`OPENAI_API_KEY=OPAQUEOPENAI client_secret=OPAQUECLIENT {"api.key":"OPAQUEJSON"} password="OPAQUE\" ESCAPED TAIL"`,
    );
    expect(text).not.toContain("OPAQUEOPENAI");
    expect(text).not.toContain("OPAQUECLIENT");
    expect(text).not.toContain("OPAQUEJSON");
    expect(text).not.toContain("OPAQUE");
    expect(text).not.toContain("ESCAPED TAIL");
    expect(text.match(/\[redacted credential\]/g)).toHaveLength(4);
  });

  it("redacts complete shell-quoted and escaped unquoted values", () => {
    const text = redactObserveText(
      String.raw`OPENAI_API_KEY=$'PLANTED ANSI SECRET' API_KEY=$"PLANTED LOCALE SECRET" API_KEY=foo\ bar API_KEY=$'PLANTED\' QUOTED TAIL'`,
    );
    expect(text).not.toContain("PLANTED");
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("bar");
    expect(text).not.toContain("QUOTED TAIL");
    expect(text.match(/\[redacted credential\]/g)).toHaveLength(4);

    const boundaries = String.raw`path=foo\ bar author=$'VISIBLE VALUE'`;
    expect(redactObserveText(boundaries)).toBe(boundaries);
  });

  it("redacts complete escaped single-quoted values", () => {
    const text = redactObserveText(String.raw`passwd='OPAQUE\' SINGLE VALUE'`);
    expect(text).not.toContain("OPAQUE");
    expect(text).not.toContain("SINGLE VALUE");
    expect(text).toBe("[redacted credential]");
  });

  it("never returns a Firstmate or crewmate system prompt", () => {
    expect(
      redactObserveText("You are Firstmate 3000, the user's calm desktop first officer. Extra."),
    ).toBe("[system prompt redacted]");
    expect(
      redactObserveText("You are a crewmate: a background worker aboard Firstmate 3000."),
    ).toBe("[system prompt redacted]");
    expect(
      redactObserveText(
        "You are the first mate aboard Infinitary, the user's calm desktop first officer. Extra.",
      ),
    ).toBe("[system prompt redacted]");
    expect(
      redactObserveText(
        "You are a crewmate: a background worker aboard Infinitary, working for the first mate.",
      ),
    ).toBe("[system prompt redacted]");
  });
});

/**
 * A secret a command takes as a separate word stayed readable after its flag, while the same one after `=` was
 * hidden. The flag stays readable, so a listing of start commands still says what it starts.
 */
describe("a value after a sensitive flag", () => {
  const VALUE = "made.up-Marker/0001+x";
  const HIDDEN = "[redacted credential]";

  it.each([
    [
      "a flag after one with no value",
      `srv --token --api-key ${VALUE}`,
      `srv --token --api-key ${HIDDEN}`,
    ],
    [
      "a YAML flag after one with no value",
      `- --token\n- --api-key\n- ${VALUE}`,
      `- --token\n- --api-key\n- ${HIDDEN}`,
    ],
    ["a flag and a space", `srv --api-key ${VALUE} --port 80`, `srv --api-key ${HIDDEN} --port 80`],
    ["the end of the text", `srv --token ${VALUE}`, `srv --token ${HIDDEN}`],
    ["a prefixed name", `srv --mcp-client-secret ${VALUE}`, `srv --mcp-client-secret ${HIDDEN}`],
    ["a name in one word", `srv --apiKey ${VALUE}`, `srv --apiKey ${HIDDEN}`],
    ["one dash", `New-Thing -Password ${VALUE} -Force`, `New-Thing -Password ${HIDDEN} -Force`],
    ["quotes", `srv --password "two words" -v`, `srv --password "${HIDDEN}" -v`],
    ["quotes left open", `srv --password "two wor`, `srv --password "${HIDDEN}`],
    ["a comma inside", `srv --password a,b,c, then`, `srv --password ${HIDDEN}, then`],
    [
      "a command inside JSON",
      String.raw`{"cmd":"srv --password \"two words\" -v"}`,
      String.raw`{"cmd":"srv --password \"${HIDDEN}\" -v"}`,
    ],
    ["a continued line", `srv --token \\\n  ${VALUE}`, `srv --token \\\n  ${HIDDEN}`],
    [
      "a JSON list",
      `{"args":["-y","--api-key","${VALUE}","--port","80"]}`,
      `{"args":["-y","--api-key","${HIDDEN}","--port","80"]}`,
    ],
    [
      "a list over several lines",
      `[\n  "--api-key",\n  "${VALUE}"\n]`,
      `[\n  "--api-key",\n  "${HIDDEN}"\n]`,
    ],
    ["a TOML list", `args = ['--token', '${VALUE}']`, `args = ['--token', '${HIDDEN}']`],
    [
      "a list inside JSON",
      String.raw`"[\"--token\", \"${VALUE}\"]"`,
      String.raw`"[\"--token\", \"${HIDDEN}\"]"`,
    ],
    ["quoted words", `'srv' '--token' '${VALUE}'`, `'srv' '--token' '${HIDDEN}'`],
    [
      "a YAML list",
      `args:\n  - --token\n  - ${VALUE}\n  - --port`,
      `args:\n  - --token\n  - ${HIDDEN}\n  - --port`,
    ],
    ["a color code before it", `\u001b[32m--token ${VALUE}`, `\u001b[32m--token ${HIDDEN}`],
    [
      "a written line break before it",
      String.raw`"srv\n--token ${VALUE}"`,
      String.raw`"srv\n--token ${HIDDEN}"`,
    ],
    ["a sentence's end", `It runs with --token ${VALUE}.`, `It runs with --token ${HIDDEN}.`],
    ["setenv", `setenv API_TOKEN ${VALUE}`, `setenv API_TOKEN ${HIDDEN}`],
    [
      "a connection address",
      `psql postgres://app:${VALUE.replace("/", "")}@db.example:5432/x`,
      `psql postgres://app:${HIDDEN}@db.example:5432/x`,
    ],
  ])("is hidden with %s", (_form, text, hidden) => {
    expect(redactObserveText(text)).toBe(hidden);
    expect(redactObserveText(hidden)).toBe(hidden);
  });

  it("is hidden as the next entry of a list, at any depth", () => {
    expect(
      redactDeep({ servers: [{ command: "npx", args: ["-y", "--api-key", VALUE, "--port", 80] }] }),
    ).toEqual({
      servers: [{ command: "npx", args: ["-y", "--api-key", HIDDEN, "--port", 80] }],
    });
    const plain = { args: ["--token", "--port", "80", "--session", VALUE, "token", VALUE] };
    expect(redactDeep(plain)).toEqual(plain);
  });

  it.each([
    ["another flag", "srv --token --port 80"],
    ["another short flag", "srv --password -v"],
    ["another flag in a list", '["--token", "--json", "out"]'],
    ["another flag on the next YAML line", "- --token\n- --port\n- 80"],
    ["a name that is often no secret", "claude --session blue-heron --session-id 42 --auth basic"],
    ["a flag that only holds a name", "srv --token-file tokens.txt --password-stdin reads"],
    ["a flag's description", "  --token      The token to sign in with"],
    ["a sentence", "Pass --api-key or --token to sign in; --password is optional."],
    ["a stand-in for a value", "srv --token <token> --password $PASSWORD --api-key $" + "{KEY}"],
    ["a command's own substitution", 'curl --token "$(gh auth token)" x'],
    ["a name with no dash", "The token expired and the password changed."],
    ["an address with no password", "ssh://git@host.example/a:b@c http://localhost:3000/@me"],
    [
      "a word that ends in a sensitive name",
      "the $" + "{size}-token limit and the `context`-token window",
    ],
    ["a search for a password", "sed -E 's#vnc://:[^@]*@#vnc://#'"],
    ["a short flag", "mkdir -p out && ssh -p 2222 host"],
  ])("stays as it was before %s", (_form, text) => {
    expect(redactObserveText(text)).toBe(text);
  });
});

/**
 * Formal verification, property test: a value written as a word of its own after a sensitive flag is hidden whole,
 * whatever the flag, the form and the text around it, and every other character stays as it was; the same word after
 * a flag that names no secret stays. The ask was to hide such a value and keep the flag readable.
 */
describe("a value after a sensitive flag is hidden whole", () => {
  const SEED = 26112;
  const CASES = 5000;
  const { next, pick } = seeded(SEED);
  const INNER = [..."ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789+/=~._-!%^*:,@"];
  const EDGE = [..."ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"];
  const secret = (extra: string[] = []) =>
    `${pick(EDGE)}${Array.from({ length: 6 + Math.floor(next() * 40) }, () => pick([...INNER, ...extra])).join("")}7${pick(EDGE)}`;
  const SECRET_FLAGS = [
    "--api-key",
    "--apiKey",
    "--API_KEY",
    "--token",
    "-token",
    "--access-token",
    "--github-pat",
    "--client-secret",
    "--db.password",
    "-Password",
    "--passphrase",
    "--cookie",
    "--otp",
    "--bearer",
    "--ssh-key",
    "--connection-string",
  ];
  const PLAIN_FLAGS = [
    "--port",
    "--session",
    "--session-id",
    "--auth",
    "--token-file",
    "--keyboard",
  ];
  const AROUND = ["", "$ npx srv", "The server started.", "東京 3.5", "port: 631", "- item"];
  type Form = (flag: string, value: string) => string;
  const BARE: Form[] = [
    (flag, value) => `srv ${flag} ${value}`,
    (flag, value) => `srv ${flag} ${value} --port 80`,
    (flag, value) => `srv ${flag}\t${value} -v`,
    (flag, value) => `srv ${flag} \\\n    ${value} \\\n    --port 80`,
    (flag, value) => `args:\n  - ${flag}\n  - ${value}\n  - --port`,
    (flag, value) => `{"command":"srv ${flag} ${value}"}`,
  ];
  const QUOTED: Form[] = [
    (flag, value) => `srv ${flag} "${value}" --port 80`,
    (flag, value) => `srv ${flag} '${value}'`,
    (flag, value) => `{"args":["-y","${flag}","${value}","--port"]}`,
    (flag, value) => `[\n  "${flag}",\n  "${value}"\n]`,
    (flag, value) => `args = ['${flag}', '${value}']`,
    (flag, value) => `{"text":"[\\"${flag}\\", \\"${value}\\"]"}`,
    (flag, value) => `'srv' '${flag}' '${value}'`,
  ];

  it(`holds for ${CASES} texts, seed ${SEED}`, () => {
    for (let round = 0; round < CASES; round++) {
      const quoted = next() < 0.5;
      const sensitive = next() < 0.8;
      const value = secret(quoted ? [" "] : []);
      const flag = pick(sensitive ? SECRET_FLAGS : PLAIN_FLAGS);
      const form = pick(quoted ? QUOTED : BARE);
      const [before, after] = [pick(AROUND), pick(AROUND)];
      const written = (word: string) => `${before}\n${form(flag, word)}\n${after}`;
      const expected = written(sensitive ? "[redacted credential]" : value);
      expect(redactObserveText(written(value)), JSON.stringify(written(value))).toBe(expected);
      expect(redactObserveText(expected)).toBe(expected);
      const args = ["-y", flag, value, "--port", "80"];
      expect(redactDeep({ args }).args[2]).toBe(sensitive ? "[redacted credential]" : value);
      const flags = written(pick(["--port", "-v", "--no-color"]));
      expect(redactObserveText(flags)).toBe(flags);
    }
  });
});

/**
 * Formal verification, property test: every line of a whole private key is hidden, whatever label, separator, quotes
 * or header it comes with, and the lines around it stay as they were. The expected text is worked out from the parts
 * each case was built from. A follow-up to hiding keys whose header names no type asked for it.
 */
describe("a labelled private key is hidden whole", () => {
  const SEED = 17194;
  const CASES = 3000;
  const { next, pick } = seeded(SEED);
  const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const base64 = (length: number) => Array.from({ length }, () => pick([...BASE64])).join("");
  const SECRET_LABELS = [
    "private_key",
    "PRIVATE_KEY",
    "Private key",
    "privateKey",
    "signing key",
    "SSH_KEY",
    "TLS_PRIVATE_KEY",
    "deploy.secret",
    "token",
    "password",
    "service_account_key",
    "auth",
  ];
  const PLAIN_LABELS = ["pem", "The file holds", "key", "identity", "author"];
  const LINES = ["port: 631", "queue = front-office", "The printer answered.", "", "東京 3.5"];

  it(`holds for ${CASES} texts, seed ${SEED}`, () => {
    for (let round = 0; round < CASES; round++) {
      const type = pick(["", "RSA ", "EC ", "DSA ", "OPENSSH ", "ENCRYPTED "]);
      const body = Array.from({ length: 1 + Math.floor(next() * 5) }, () => base64(64));
      const lines = [
        `-----BEGIN ${type}PRIVATE KEY-----`,
        ...body,
        base64(1 + Math.floor(next() * 63)) + pick(["", "=", "=="]),
        `-----END ${type}PRIVATE KEY-----`,
      ];
      const key = lines.join(pick(["\n", "\r\n", "\\n"]));
      const secret = next() < 0.75;
      const label = pick(secret ? SECRET_LABELS : PLAIN_LABELS);
      const separator = pick([":", ": ", "=", " = ", ":\n", ": \r\n", "=\n", ":\n\n  "]);
      const quote = pick(["", "", '"', "'"]);
      const before = pick(LINES);
      const after = pick(LINES);
      const text = `${before}\n${label}${separator}${quote}${key}${quote}\n${after}`;
      const hidden = secret
        ? "[redacted credential]"
        : `${label}${separator}${quote}[redacted key]${quote}`;
      expect(redactObserveText(text), JSON.stringify(text)).toBe(`${before}\n${hidden}\n${after}`);
    }
  });
});

describe("redactDeep", () => {
  it("reaches a credential at any depth, in arrays, values and keys", () => {
    const redacted = redactDeep({
      args: {
        env: {
          OPENAI_API_KEY: "opaque-openai-value",
          access_token: "opaque-access-value",
          password: "hunter2",
          numeric_token: 7,
          cookie: false,
          secret: { nested: ["value"] },
          retries: 3,
        },
        headers: ["Bearer abc.def", { Authorization: "opaque-header-value" }],
      },
      evidence: [
        'answered with "password=hunter2hunter2"',
        String.raw`{"access.token":"OPAQUE\" NESTED VALUE"}`,
      ],
      counts: { ghp_abcdefghij: 3 },
      sibling: { token: "opaque-token-value", visible: "keep me" },
      at: 42,
      ok: true,
      nothing: null,
    });
    expect(JSON.stringify(redacted)).not.toContain("opaque-openai-value");
    expect(JSON.stringify(redacted)).not.toContain("opaque-access-value");
    expect(JSON.stringify(redacted)).not.toContain("opaque-header-value");
    expect(JSON.stringify(redacted)).not.toContain("hunter2");
    expect(JSON.stringify(redacted)).not.toContain("OPAQUE NESTED VALUE");
    expect(JSON.stringify(redacted)).not.toContain("abc.def");
    expect(JSON.stringify(redacted)).not.toContain("ghp_abcdefghij");
    expect(redacted.args.env.numeric_token).toBe("[redacted credential]");
    expect(redacted.args.env.cookie).toBe("[redacted credential]");
    expect(redacted.args.env.secret).toBe("[redacted credential]");
    expect(redacted.args.env.retries).toBe(3);
    expect(redacted.sibling.visible).toBe("keep me");
    expect(Object.keys(redacted)).toEqual([
      "args",
      "evidence",
      "counts",
      "sibling",
      "at",
      "ok",
      "nothing",
    ]);
    expect(redacted.at).toBe(42);
    expect(redacted.ok).toBe(true);
    expect(redacted.nothing).toBeNull();
  });

  it("redacts every GitHub sign-in shape, the app's own OAuth sign-in included", () => {
    for (const token of ["gho_abc123XYZ", "ghu_abc123XYZ", "ghs_abc123XYZ", "ghr_abc123XYZ"]) {
      expect(redactObserveText(`signed in with ${token} here`)).toBe(
        "signed in with [redacted token] here",
      );
    }
  });

  it("is idempotent, so a record redacted twice is unchanged", () => {
    const once = redactDeep({ text: "key sk-ant-api03-SECRET and Bearer tok.en" });
    expect(redactDeep(once)).toEqual(once);
  });
});
