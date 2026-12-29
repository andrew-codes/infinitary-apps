import { describe, expect, it } from "vitest";
import { HEX_DIGITS, madeUpKeys } from "../../../tests/helpers/madeUpKeys";
import { KEY_HIDDEN } from "../keyFormats";
import { FileKeys } from "./downloadKeys";

/**
 * The keys in a file a signed-in task browser downloads never reach its
 * crewmate (INF-4121's approved plan, the downloads part;
 * docs/task-browser.md, "A key in a download"), on made-up keys only.
 */

function read(lines: string[], name?: string): string[] {
  const keys = new FileKeys(name);
  return lines.map((line) => keys.line(line));
}

const draw = madeUpKeys(4_132);
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const DIGITS = "0123456789";
const DASHES = "-----";

/** The files sites give a key in, each around one secret of the length and letters it uses there. */
const SHAPES: { name: string; secret: () => string; file: (secret: string) => string[] }[] = [
  {
    name: "a cloud console's access key table",
    secret: () => draw(40, BASE64),
    file: (secret) => [
      "Access key ID,Secret access key",
      `${draw(20, "ABCDEFGH234567")},${secret}`,
    ],
  },
  {
    name: "a table with a hexadecimal token far below its heading",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [
      "User name,Token,Created",
      "ann,none,2026-12-01",
      "bob,none,2026-12-02",
      "cy,none,2026-12-03",
      `deploy,${secret},2026-12-04`,
    ],
  },
  {
    name: "an OAuth client's JSON on one line",
    secret: () => draw(24),
    file: (secret) => [
      `{"web":{"client_id":"example-app","client_secret":"${secret}","redirect_uris":["https://app.example/back"]}}`,
    ],
  },
  {
    name: "a service account's private key in JSON",
    secret: () => draw(64, BASE64),
    file: (secret) => [
      "{",
      '  "type": "service_account",',
      `  "private_key": "${DASHES}BEGIN PRIVATE KEY${DASHES}\\n${secret}\\n${DASHES}END PRIVATE KEY${DASHES}\\n",`,
      '  "client_email": "deploy@example.com"',
      "}",
    ],
  },
  {
    name: "an environment file",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => ["# made today", "REGION=us-west-2", `export API_SECRET=${secret}`],
  },
  {
    name: "a private key's last short line",
    secret: () => `${draw(9, BASE64)}=`,
    file: (secret) => [
      `${DASHES}BEGIN EC PRIVATE KEY${DASHES}`,
      draw(64, BASE64),
      secret,
      `${DASHES}END EC PRIVATE KEY${DASHES}`,
    ],
  },
  {
    name: "a name and value pair on one line",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [
      `[{"key":"region","value":"us-west-2"},{"key":"api_token","value":"${secret}"}]`,
    ],
  },
  {
    name: "a name and value pair on two lines",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => ["env:", "  - name: API_TOKEN", `    value: ${secret}`],
  },
  {
    name: "a table row with a quoted comma",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => ["Owner,Token,Created", `"Lovelace, Ada",${secret},2026-12-24`],
  },
  {
    name: "the last of a list of tokens on lines of their own",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [
      "{",
      '  "tokens": [',
      ...Array.from({ length: 4 }, () => `    "${draw(32, HEX_DIGITS)}",`),
      `    "${secret}"`,
      "  ]",
      "}",
    ],
  },
  {
    name: "the last of a list of tokens on one line",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [
      `{"tokens":["${draw(32, HEX_DIGITS)}","${draw(32, HEX_DIGITS)}","${secret}"],"count":3}`,
    ],
  },
  {
    name: "a token after a commented certificate",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [
      `# ${DASHES}BEGIN CERTIFICATE${DASHES}`,
      `# ${draw(64, BASE64)}`,
      `# ${DASHES}END CERTIFICATE${DASHES}`,
      `API_TOKEN=${secret}`,
    ],
  },
  {
    name: "a token after a certificate that is cut short",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [
      `${DASHES}BEGIN CERTIFICATE${DASHES}`,
      draw(64, BASE64),
      "",
      `API_TOKEN=${secret}`,
    ],
  },
  {
    name: "an OpenVPN static key's last line",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [
      "<tls-auth>",
      `${DASHES}BEGIN OpenVPN Static key V1${DASHES}`,
      ...Array.from({ length: 15 }, () => draw(32, HEX_DIGITS)),
      secret,
      `${DASHES}END OpenVPN Static key V1${DASHES}`,
    ],
  },
  {
    name: "an OpenVPN client key's last short line",
    secret: () => `${draw(9, BASE64)}=`,
    file: (secret) => [
      `${DASHES}BEGIN OpenVPN tls-crypt-v2 client key${DASHES}`,
      draw(64, BASE64),
      secret,
      `${DASHES}END OpenVPN tls-crypt-v2 client key${DASHES}`,
    ],
  },
  {
    name: "recovery codes of 8 digits, numbered in two columns",
    secret: () => `${draw(4, DIGITS)} ${draw(4, DIGITS)}`,
    file: (secret) => [
      "SAVE YOUR BACKUP CODES",
      "Keep these backup codes somewhere safe but accessible.",
      "",
      `1. ${draw(4, DIGITS)} ${draw(4, DIGITS)}\t\t 6. ${draw(4, DIGITS)} ${draw(4, DIGITS)}`,
      `2. ${draw(4, DIGITS)} ${draw(4, DIGITS)}\t\t 7. ${secret}`,
      "",
      "(someone@example.com)",
    ],
  },
  {
    name: "recovery codes in a JSON list",
    secret: () => `${draw(5, HEX_DIGITS)}-${draw(5, HEX_DIGITS)}`,
    file: (secret) => [
      `{"user":"ann","recovery_codes":["${draw(5, HEX_DIGITS)}-${draw(5, HEX_DIGITS)}","${secret}"]}`,
    ],
  },
  {
    name: "a list of recovery codes as objects on one line",
    secret: () => draw(8, DIGITS),
    file: (secret) => [
      `{"backup_codes":[{"code":"${draw(8, DIGITS)}","used":true},{"code":"${secret}","used":false}]}`,
    ],
  },
  {
    name: "a list of recovery codes as objects on lines of their own",
    secret: () => draw(8, DIGITS),
    file: (secret) => [
      '"backup_codes": [',
      "  {",
      `    "code": "${secret}",`,
      '    "used": false',
      "  }",
      "]",
    ],
  },
  {
    name: "recovery codes each named by its number",
    secret: () => draw(8, DIGITS),
    file: (secret) => [
      "Recovery codes",
      ...[1, 2, 3].map((at) => `Code ${at}: ${draw(8, DIGITS)}`),
      `Code 4: ${secret}`,
    ],
  },
  {
    name: "a table row where only the token is filled in",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => ["Name,Token", "ann,none", "bob,none", "cy,none", `,${secret}`],
  },
  {
    name: "the last of several keys in one setting",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [`API_KEYS=${draw(32, HEX_DIGITS)},${draw(32, HEX_DIGITS)},${secret}`],
  },
  {
    name: "the last of several keys on lines that end in a comma",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [
      "API keys:",
      ...Array.from({ length: 3 }, () => `${draw(32, HEX_DIGITS)},`),
      secret,
    ],
  },
  {
    name: "a name and value pair with a field between them",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => [`{"key":"api_token","enabled":true,"value":"${secret}"}`],
  },
  {
    name: "a key alone under its label",
    secret: () => draw(32, HEX_DIGITS),
    file: (secret) => ["Your API key", "", secret],
  },
];

describe("a key in a downloaded file", () => {
  it.each(SHAPES)("is never in what the crewmate reads: $name", ({ secret, file }) => {
    for (let at = 0; at < 500; at += 1) {
      const key = secret();
      const shown = read(file(key)).join("\n");
      expect(shown).not.toContain(key);
      expect(shown).toContain(KEY_HIDDEN);
    }
  });

  it("hides every code of a file only its name labels, as a site saves recovery codes", () => {
    for (let at = 0; at < 500; at += 1) {
      const codes = Array.from(
        { length: 16 },
        () => `${draw(5, HEX_DIGITS)}-${draw(5, HEX_DIGITS)}`,
      );
      expect(read(codes, "example-recovery-codes.txt")).toEqual(codes.map(() => KEY_HIDDEN));
    }
  });

  it("reads on after a commented private key", () => {
    const frame = (word: string) => `# ${DASHES}${word} EC PRIVATE KEY${DASHES}`;
    expect(
      read([frame("BEGIN"), `# ${draw(64, BASE64)}`, frame("END"), "region = us-west-2"]),
    ).toEqual([frame("BEGIN"), KEY_HIDDEN, frame("END"), "region = us-west-2"]);
  });

  it("leaves the words, dates and short numbers in a file of recovery codes", () => {
    const words = [
      "Recovery codes for ann@example.com",
      "Made on 2026-12-24. Each works once; 10 codes are left.",
      "2026-12-24",
    ];
    expect(read(words)).toEqual(words);
  });

  it("leaves the names, headings and other values around it as they were", () => {
    const key = draw(40, BASE64);
    expect(read(["User name,Secret access key,Region", `deploy-bot,${key},us-west-2`])).toEqual([
      "User name,Secret access key,Region",
      `deploy-bot,${KEY_HIDDEN},us-west-2`,
    ]);
    expect(read(["REGION=us-west-2", `API_SECRET=${key}`])).toEqual([
      "REGION=us-west-2",
      `API_SECRET=${KEY_HIDDEN}`,
    ]);
  });

  it("leaves an ordinary export, a certificate and a package's hashes as they are", () => {
    const ordinary = [
      "Date,Order,Buyer,Total,Link",
      "2026-12-24,112-3456789-1234567,someone@example.com,42.50,https://shop.example/orders/112-3456789",
      '  "token_uri": "https://oauth2.googleapis.com/token",',
      `  "integrity": "sha512-${draw(86, BASE64)}==",`,
      `<img src="data:image/png;base64,${draw(400, BASE64)}">`,
      `${DASHES}BEGIN CERTIFICATE${DASHES}`,
      draw(64, BASE64),
      draw(64, BASE64),
      `${DASHES}END CERTIFICATE${DASHES}`,
      `ssh-rsa ${draw(372, BASE64)} someone@example.com`,
      '[{"key":"commit","value":"3f9a2b7c4d1e8f6a9b0c1d2e3f4a5b6c7d8e9f0a"}]',
      '"Bolt, 5 mm",12345678,94110',
      "Commit 3f9a2b7c4d1e8f6a9b0c1d2e3f4a5b6c7d8e9f0a deployed Q3Report_Final_v2.pdf.",
    ];
    expect(read(ordinary)).toEqual(ordinary);
  });
});
