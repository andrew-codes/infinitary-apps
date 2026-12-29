import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** How the relay ends on an image that holds nothing it can run on. */
export const RELAY_MISSING = 3;

/** Perl first: Debian's smallest image has it, and only BusyBox's nc can hand a connection to a program. */
// i18n-exempt: a shell script
const RELAY = `if command -v perl >/dev/null 2>&1; then exec perl -e "$1" "$3" "$4"; fi
if nc --help 2>&1 | grep -q BusyBox; then exec sh -c "$2" relay "$3" "$4"; fi
exit ${RELAY_MISSING}`;

/** The standard's helpers, passed as arguments so that nothing is written inside. */
export class RelayInside {
  readonly #texts = new Map<string, Promise<string>>();

  constructor(private readonly helpers: string) {}

  #text(name: string): Promise<string> {
    let text = this.#texts.get(name);
    if (!text) {
      text = readFile(join(this.helpers, name), "utf8");
      this.#texts.set(name, text);
    }
    return text;
  }

  /** Listens on loopback inside and carries each connection out as frames. */
  async carry(service: string, port: number): Promise<string[]> {
    const [perl, shell] = await Promise.all([this.#text("relay.pl"), this.#text("relay.sh")]);
    return ["/bin/sh", "-c", RELAY, "relay", perl, shell, service, String(port)];
  }

  /** Joins an exec's own streams to a port on loopback inside. */
  async dial(port: number): Promise<string[]> {
    return ["/bin/sh", "-c", await this.#text("dial.sh"), "dial", String(port)];
  }
}
