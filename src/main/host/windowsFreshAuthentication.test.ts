import { describe, expect, it } from "vitest";
import {
  accountOf,
  createWindowsFreshAuthentication,
  HELLO_AVAILABILITY,
  HELLO_UNANSWERED,
  parameterizedIid,
  type WindowsAuthenticationApi,
} from "./windowsFreshAuthentication";

// Intent: the captain's answers on INF-4260: "Add Secrets on Windows first"
// and Take over confirmed "with Windows Hello on that PC, or your Windows
// password when Hello is off". A dismissed Hello approves nothing and never
// falls back to the password (docs/secrets.md, "Trusted approvals").

function windows(answers: {
  availability: number | undefined;
  hello?: number | "unstarted";
  password?: boolean;
}) {
  const asked: string[] = [];
  const api: WindowsAuthenticationApi = {
    helloAvailability: async () => answers.availability,
    helloVerify: async (reason, window) => {
      asked.push(`hello:${reason}:${window ? "window" : "alone"}`);
      return answers.hello ?? -1;
    },
    passwordConfirm: async (reason) => {
      asked.push(`password:${reason}`);
      return answers.password ?? false;
    },
    passwordSet: async () => undefined,
  };
  return { api, asked };
}

const VERIFIED = 0;
const CANCELED = 6;
const window = () => Buffer.alloc(8, 1);

describe("Windows fresh authentication", () => {
  it("confirms with Windows Hello, in the app's window, when Hello is set up", async () => {
    const { api, asked } = windows({ availability: HELLO_AVAILABILITY.available, hello: VERIFIED });
    const confirm = createWindowsFreshAuthentication({ window }, api);
    expect(await confirm?.available()).toBe(true);
    expect(await confirm?.confirm("Allow Deploy key")).toBe(true);
    expect(asked).toEqual(["hello:Allow Deploy key:window"]);
  });

  // Intent: INF-16010's plan, part words-outside: the dialog's reason carries no email, network address or key while
  // the window hides them (docs/private-details.md, "Words the system draws").
  it("asks with stand-ins for the details the window hides", async () => {
    const { api, asked } = windows({ availability: HELLO_AVAILABILITY.available, hello: VERIFIED });
    const confirm = createWindowsFreshAuthentication({ window }, api);
    expect(await confirm?.confirm("Copy the GitHub token for sam.lee@northwind.example?")).toBe(
      true,
    );
    expect(asked).toEqual(["hello:Copy the GitHub token for [hidden email address]?:window"]);
  });

  it("never falls back to the password after a dismissed Hello", async () => {
    const { api, asked } = windows({
      availability: HELLO_AVAILABILITY.available,
      hello: CANCELED,
      password: true,
    });
    expect(await createWindowsFreshAuthentication({}, api)?.confirm("Allow")).toBe(false);
    expect(asked).toEqual(["hello:Allow:alone"]);
  });

  it.each([
    HELLO_AVAILABILITY.notConfiguredForUser,
    HELLO_AVAILABILITY.disabledByPolicy,
    HELLO_AVAILABILITY.deviceNotPresent,
    undefined,
  ])("asks for the Windows password where Hello answers %s", async (availability) => {
    const { api, asked } = windows({ availability, password: true });
    expect(await createWindowsFreshAuthentication({}, api)?.confirm("Allow")).toBe(true);
    expect(asked).toEqual(["password:Allow"]);
    const refused = windows({ availability, password: false });
    expect(await createWindowsFreshAuthentication({}, refused.api)?.confirm("Allow")).toBe(false);
  });

  it("asks for the password when Windows could not show Hello at all, and refuses while it is busy", async () => {
    const unstarted = windows({
      availability: HELLO_AVAILABILITY.available,
      hello: "unstarted",
      password: true,
    });
    expect(await createWindowsFreshAuthentication({}, unstarted.api)?.confirm("Allow")).toBe(true);
    expect(unstarted.asked).toEqual(["hello:Allow:alone", "password:Allow"]);

    const busy = windows({ availability: HELLO_AVAILABILITY.deviceBusy, password: true });
    expect(await createWindowsFreshAuthentication({}, busy.api)?.confirm("Allow")).toBe(false);
    expect(busy.asked).toEqual([]);
  });

  it("asks one confirmation at a time, and a failed one still lets the next ask", async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const api: WindowsAuthenticationApi = {
      helloAvailability: async () => HELLO_AVAILABILITY.available,
      helloVerify: async (reason) => {
        order.push(`start:${reason}`);
        if (reason === "first") await new Promise<void>((resolve) => (release = resolve));
        if (reason === "second") throw new Error("Hello went away");
        order.push(`end:${reason}`);
        return VERIFIED;
      },
      passwordConfirm: async () => false,
      passwordSet: async () => undefined,
    };
    const confirm = createWindowsFreshAuthentication({}, api);
    const first = confirm?.confirm("first");
    const second = confirm?.confirm("second");
    const third = confirm?.confirm("third");
    while (order.length === 0) await new Promise((resolve) => setImmediate(resolve));
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    expect(await third).toBe(true);
    expect(order).toEqual(["start:first", "end:first", "start:second", "start:third", "end:third"]);
  });
});

// Intent: #791 (INF-12094's reproduction, fix direction 2): a run with no window shows its prompt
// over the window opened beside it. That window can close as the prompt goes out, and must not
// cost the person the prompt they had before.
describe("a prompt shown over another program's window", () => {
  it.each(["unstarted", HELLO_UNANSWERED] as const)(
    "stands on its own where Windows answers %s over that window",
    async (over) => {
      const asked: string[] = [];
      const api: WindowsAuthenticationApi = {
        helloAvailability: async () => HELLO_AVAILABILITY.available,
        helloVerify: async (_reason, window) => {
          asked.push(window ? "over the window" : "alone");
          return window ? over : VERIFIED;
        },
        passwordConfirm: async () => false,
        passwordSet: async () => undefined,
      };
      const confirm = createWindowsFreshAuthentication({}, api)?.over?.(async () => 264_502);
      expect(await confirm?.confirm("Allow")).toBe(true);
      expect(asked).toEqual(["over the window", "alone"]);
    },
  );

  it("asks nothing again after the person dismissed it there", async () => {
    const { api, asked } = windows({
      availability: HELLO_AVAILABILITY.available,
      hello: CANCELED,
      password: true,
    });
    const confirm = createWindowsFreshAuthentication({}, api)?.over?.(async () => 264_502);
    expect(await confirm?.confirm("Allow")).toBe(false);
    expect(asked).toEqual(["hello:Allow:window"]);
  });
});

describe("an unanswered Windows Hello prompt", () => {
  // Intent: #1591 (INF-13822's reproduction): an unanswered Hello prompt held every later
  // confirmation with no limit, and a prompt still asked for a PIN after its ask ended.
  it("comes down when its confirmation ends, and one that ended while waiting is never shown", async () => {
    const shown: string[] = [];
    const api: WindowsAuthenticationApi = {
      helloAvailability: async () => HELLO_AVAILABILITY.available,
      // As Windows does after IAsyncInfo.Cancel: the prompt answers as not verified.
      helloVerify: (reason, _window, ended) => {
        shown.push(reason);
        if (reason !== "stuck") return Promise.resolve(VERIFIED);
        return new Promise((resolve) =>
          ended?.addEventListener("abort", () => resolve(CANCELED), { once: true }),
        );
      },
      passwordConfirm: async () => true,
      passwordSet: async () => undefined,
    };
    const confirm = createWindowsFreshAuthentication({}, api);
    const stuckEnds = new AbortController();
    const queuedEnds = new AbortController();
    const stuck = confirm?.confirm("stuck", stuckEnds.signal);
    const queued = confirm?.confirm("queued", queuedEnds.signal);
    const next = confirm?.confirm("next", new AbortController().signal);
    while (shown.length === 0) await new Promise((resolve) => setImmediate(resolve));
    queuedEnds.abort();
    stuckEnds.abort();
    expect(await stuck).toBe(false);
    expect(await queued).toBe(false);
    expect(await next).toBe(true);
    expect(shown).toEqual(["stuck", "next"]);
  });
});

describe("the Windows Runtime ids", () => {
  it("derives a parameterized interface's id as Windows does", () => {
    // IAsyncOperation<bool>, as windows.foundation.h publishes it.
    expect(parameterizedIid("pinterface({9fc2b0bb-e446-44e2-aa61-9cab8f636af2};b1)")).toBe(
      "cdb5efb3-5788-509d-9be1-71ccb8a3362a",
    );
  });
});

describe("accountOf", () => {
  it("splits the name Windows' dialog answers into the account LogonUserW takes", () => {
    expect(accountOf("MicrosoftAccount\\sam@example.com", "")).toEqual([
      "sam@example.com",
      "MicrosoftAccount",
    ]);
    expect(accountOf("DESKTOP-4F2\\sam", "")).toEqual(["sam", "DESKTOP-4F2"]);
    expect(accountOf("sam@corp.example", "")).toEqual(["sam@corp.example", null]);
    expect(accountOf("sam", "")).toEqual(["sam", "."]);
    expect(accountOf("sam", "CORP")).toEqual(["sam", "CORP"]);
  });
});

// Intent: outside report #1491 - a Windows PC that can be asked neither Hello
// nor a password, since the account has none, offered Allows no press could
// carry out. Such a PC says it cannot confirm once the person's own empty entry
// showed there is no password, and the app never tries a sign-in to find out,
// since Windows counts a wrong one towards locking the account (docs/secrets.md,
// "Trusted approvals").
//
// Checked over every order of up to four events on one PC, for every answer Hello
// gives and every account below.

const EVENTS = [
  "read",
  "restart",
  "set a password",
  "remove it",
  "change Hello",
  "enter nothing",
  "enter nothing, then set one before the app hears",
  "remove it with the dialog up, then enter nothing",
  "enter the password",
  "cancel",
] as const;
type Event = (typeof EVENTS)[number];
const LONGEST = 4;
/** Accounts whose password's age this PC cannot tell: a domain's, and one Windows fails to read. */
const UNTOLD = ["kept elsewhere", "unreadable"];
const ACCOUNTS = ["never had a password", "password removed", "has a password", ...UNTOLD];
const CAN_ASK_HELLO: (number | undefined)[] = [
  HELLO_AVAILABILITY.available,
  HELLO_AVAILABILITY.deviceBusy,
];
const HELLO: [string, number | undefined][] = [
  ...Object.entries(HELLO_AVAILABILITY),
  ["nothing", undefined],
];

/** One PC: what Windows holds of the account, and the app's starts on it. */
class Pc {
  private now = 50_000_000;
  private password: { set: number; empty: boolean };
  /** The password that stood from when the dialog came up until Windows answered the person's empty entry. */
  private shownEmpty: unknown;
  private pressed: Event | undefined;
  /** Times the person was asked with no press of theirs. */
  uninvited = 0;
  /** Presses answered otherwise than the person's entry deserved. */
  misjudged = 0;
  private app = this.start();

  constructor(
    private hello: number | undefined,
    private readonly account: string,
  ) {
    const empty = account !== "has a password";
    this.password = { set: account === "never had a password" ? 0 : 1_000_000, empty };
  }

  /** Whether Windows has nothing to ask for, and the person's own entry showed it in this run. */
  get nothingToAsk(): boolean {
    return (
      !CAN_ASK_HELLO.includes(this.hello) &&
      !UNTOLD.includes(this.account) &&
      this.shownEmpty === this.password
    );
  }

  private change(empty: boolean) {
    this.now += 10_300;
    this.password = { set: this.now, empty };
  }

  private start() {
    this.shownEmpty = undefined;
    const api: WindowsAuthenticationApi = {
      helloAvailability: async () => this.hello,
      helloVerify: async () => {
        if (!this.pressed) this.uninvited += 1;
        return 1;
      },
      passwordConfirm: async () => {
        if (!this.pressed) this.uninvited += 1;
        if (this.pressed === "cancel") return false;
        if (this.pressed === "enter the password") return !this.password.empty;
        const shown = this.password;
        if (this.pressed?.startsWith("remove it")) this.change(true);
        if (!this.password.empty) return false;
        this.shownEmpty = shown;
        if (this.pressed?.endsWith("hears")) this.change(false);
        return "empty";
      },
      passwordSet: async () => {
        if (this.account === "kept elsewhere") return undefined;
        if (this.account === "unreadable") throw new Error("Windows did not say");
        const { set } = this.password;
        // Windows tells the password's age in whole seconds.
        return set === 0 ? 0 : this.now - Math.floor((this.now - set) / 1_000) * 1_000;
      },
    };
    // Secrets, a copy's lock and a reset each make their own over the app's one set of bindings.
    return [1, 2].map(() => createWindowsFreshAuthentication({}, api));
  }

  available = async () => (await this.app[1]?.available()) === true;
  lacksPassword = async () => (await this.app[1]?.lacksPassword?.()) === true;

  async after(event: Event): Promise<void> {
    this.now += 10_300;
    if (event === "read") await this.available();
    else if (event === "restart") this.app = this.start();
    else if (event === "set a password") this.change(false);
    else if (event === "remove it") this.change(true);
    else if (event === "change Hello")
      this.hello = CAN_ASK_HELLO.includes(this.hello)
        ? HELLO_AVAILABILITY.notConfiguredForUser
        : HELLO_AVAILABILITY.available;
    else {
      const deserved =
        event === "enter the password" &&
        !this.password.empty &&
        !CAN_ASK_HELLO.includes(this.hello);
      this.pressed = event;
      if ((await this.app[0]?.confirm("Allow")) !== deserved) this.misjudged += 1;
      this.pressed = undefined;
    }
  }
}

function* orders(length: number): Generator<Event[]> {
  if (length === 0) return yield [];
  for (const first of orders(length - 1)) for (const next of EVENTS) yield [...first, next];
}

// A test for each answer Hello gives keeps each within vitest's own limit.
describe.each(HELLO)("a Windows account with no password, Hello answering %s", (_, hello) => {
  async function* cases() {
    // Every shorter order is the start of one of these.
    for (const account of ACCOUNTS)
      for (const order of orders(LONGEST)) {
        const pc = new Pc(hello, account);
        for (const event of order) await pc.after(event);
        yield { pc, account, order };
      }
  }

  it("cannot confirm exactly while the person's own empty entry stands for the password", async () => {
    const broken: unknown[] = [];
    const answers = { able: 0, unable: 0 };
    for await (const { pc, ...one } of cases()) {
      const able = await pc.available();
      answers[able ? "able" : "unable"] += 1;
      if (able === pc.nothingToAsk || (await pc.lacksPassword()) === able) broken.push(one);
    }
    expect(broken.slice(0, 3)).toEqual([]);
    expect(answers.able).toBeGreaterThan(1_000);
    expect(answers.unable).toBeGreaterThan(100);
  });

  it("asks only on the person's press, and confirms only the password there is", async () => {
    const broken: unknown[] = [];
    for await (const { pc, ...one } of cases())
      if (pc.uninvited > 0 || pc.misjudged > 0) broken.push(one);
    expect(broken.slice(0, 3)).toEqual([]);
  });
});
