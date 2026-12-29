import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, constants, statfs } from "node:fs/promises";
import { createConnection } from "node:net";
import { hostEnv } from "@core/hostEnv";
import { trustedSystemProgram } from "./linuxFreshAuthentication";

const CREDS = "systemd-creds";
const SOCKET = "/run/systemd/io.systemd.Credentials";
export const TPM_DEVICE = "/dev/tpmrm0";
const MAX_REPLY_BYTES = 1024 * 1024;
const TIMEOUT = 30_000;

// The first 128 bits of a systemd credential identify its key type (systemd
// src/shared/creds-util.h). Checking only for TPM would accept a system-wide
// credential or a user credential sealed with the host key alone.
const SCOPED = new Set(["ef4ac13679a9480ea7db68897f9f165d", "adbc4ca3efb64201ba881b6f2e4095ea"]);
const DIRECT = "0c7cc07b117645919c4b0bea08bc20fe";

export type Credentials = {
  kind: "user" | "device";
  encrypt(name: string, bytes: Buffer): Promise<string>;
  decrypt(name: string, blob: string): Promise<Buffer>;
};
export type TpmProbe = Credentials | "no-tpm" | "libraries" | "access" | "unsupported";

type Request = { name: string; scope: "user" } & (
  | { data: string; withKey?: "host_tpm2" }
  | { blob: string }
);
export type CredentialsHost = {
  command(
    program: typeof CREDS | "systemd-detect-virt",
    args: string[],
    input?: Buffer,
  ): Promise<{ code: number; output: Buffer }>;
  reachable(path: string, mode: number): Promise<boolean>;
  persistent(): Promise<boolean>;
  request(parameters: Request): Promise<string>;
};

function refused(): never {
  throw new Error("The system credential service did not answer.");
}

// One Varlink call per connection. Neither a service error nor the frame
// (which can contain a plaintext root) may appear in a log or exception.
const request: CredentialsHost["request"] = (parameters) =>
  new Promise((resolve, reject) => {
    const socket = createConnection(SOCKET);
    // i18n-exempt: Varlink method names in io.systemd.Credentials
    const method = "data" in parameters ? "Encrypt" : "Decrypt";
    const chunks: Buffer[] = [];
    let length = 0;
    const stop = () => {
      socket.destroy();
      for (const chunk of chunks) chunk.fill(0);
      reject(new Error("The system credential service did not answer."));
    };
    socket.once("error", stop).once("close", stop).setTimeout(TIMEOUT, stop);
    socket.once("connect", () => {
      socket.write(
        `${JSON.stringify({ method: `io.systemd.Credentials.${method}`, parameters })}\0`,
      );
    });
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      length += chunk.length;
      if (length > MAX_REPLY_BYTES) return stop();
      if (!chunk.includes(0)) return;
      const frame = Buffer.concat(chunks);
      try {
        const reply = JSON.parse(frame.toString("utf8", 0, frame.length - 1));
        const value = reply?.parameters?.[method === "Encrypt" ? "blob" : "data"];
        if (!reply.error && !reply.continues && typeof value === "string") resolve(value);
      } catch {
        // A truncated or malformed reply is a refusal, not an empty credential.
      } finally {
        frame.fill(0);
        stop();
      }
    });
  });

const system: CredentialsHost = {
  async command(program, args, input) {
    const binary = await trustedSystemProgram(program);
    if (!binary) return refused();
    return new Promise((resolve, reject) => {
      const child = execFile(
        binary,
        args,
        {
          env: hostEnv(),
          encoding: "buffer",
          timeout: TIMEOUT,
          maxBuffer: MAX_REPLY_BYTES,
        },
        (error, output) => {
          if (error && typeof error.code !== "number") {
            output.fill(0);
            reject(new Error("The system credential command did not answer."));
          } else resolve({ code: Number(error?.code ?? 0), output });
        },
      );
      child.stdin?.on("error", () => child.kill());
      child.stdin?.end(input);
    });
  },
  reachable: (path, mode) =>
    access(path, mode).then(
      () => true,
      () => false,
    ),
  persistent: async () => {
    const { type } = await statfs("/var/lib/systemd");
    return type !== 0x01021994 && type !== 0x858458f6; // tmpfs and ramfs
  },
  request,
};

function decode(text: string): Buffer {
  const bytes = Buffer.from(text, "base64");
  if (!bytes.length || bytes.toString("base64") !== text) {
    bytes.fill(0);
    refused();
  }
  return bytes;
}

function key(blob: string): string {
  return decode(blob).subarray(0, 16).toString("hex");
}

function device(host: CredentialsHost): Credentials {
  return {
    kind: "device",
    async encrypt(name, bytes) {
      const { code, output } = await host.command(
        CREDS,
        ["encrypt", "--with-key=tpm2", "--tpm2-pcrs=", `--name=${name}`, "-", "-"],
        bytes,
      );
      const blob = output.toString("utf8").replaceAll(/\s/g, "");
      if (code !== 0 || key(blob) !== DIRECT) refused();
      return blob;
    },
    async decrypt(name, blob) {
      if (key(blob) !== DIRECT) refused();
      const { code, output } = await host.command(
        CREDS,
        ["decrypt", `--name=${name}`, "-", "-"],
        Buffer.from(blob),
      );
      if (code !== 0 || !output.length) {
        output.fill(0);
        refused();
      }
      return output;
    },
  };
}

function user(host: CredentialsHost, explicit: boolean): Credentials {
  return {
    kind: "user",
    async encrypt(name, bytes) {
      const blob = await host.request({
        name,
        scope: "user",
        data: bytes.toString("base64"),
        ...(explicit ? { withKey: "host_tpm2" as const } : {}),
      });
      if (!SCOPED.has(key(blob))) refused();
      return blob;
    },
    async decrypt(name, blob) {
      if (!SCOPED.has(key(blob))) refused();
      return decode(await host.request({ name, scope: "user", blob }));
    },
  };
}

async function roundTrip(service: Credentials): Promise<boolean> {
  const name = "infinitary-probe";
  const probe = randomBytes(32);
  let opened: Buffer | undefined;
  try {
    opened = await service.decrypt(name, await service.encrypt(name, probe));
    return opened.equals(probe);
  } catch {
    return false;
  } finally {
    probe.fill(0);
    opened?.fill(0);
  }
}

export async function probeCredentials(host: CredentialsHost = system): Promise<TpmProbe> {
  try {
    const version = await host.command(CREDS, ["--version"]);
    const major = Number(/^systemd (\d+)/.exec(version.output.toString())?.[1]);
    if (version.code || !(major >= 250)) return "unsupported";
    const container = await host.command("systemd-detect-virt", ["--container", "--quiet"]);
    if (container.code !== 1 || !(await host.persistent())) return "unsupported";
    // 250 shipped encrypt/decrypt but not has-tpm2. A real round trip is
    // mandatory even when every bit reported by the newer probe is set.
    if (major >= 251) {
      const support = await host.command(CREDS, ["has-tpm2"]);
      if (support.code) {
        const flags = support.output.toString();
        return flags.includes("+driver") && flags.includes("-libraries") ? "libraries" : "no-tpm";
      }
    }
    if (major < 256) {
      if (!(await host.reachable(TPM_DEVICE, constants.R_OK | constants.W_OK))) return "access";
      const credentials = device(host);
      return (await roundTrip(credentials)) ? credentials : "unsupported";
    }
    if (!(await host.reachable(SOCKET, constants.W_OK))) return "unsupported";
    if (major >= 259) {
      // 259's explicit host_tpm2 can discard the caller's UID. Try it only
      // with random bytes. Automatic user scope still has to return the
      // scoped host+TPM id on every write, not merely on this probe.
      const explicit = user(host, true);
      if (await roundTrip(explicit)) return explicit;
    }
    const automatic = user(host, false);
    return (await roundTrip(automatic)) ? automatic : "unsupported";
  } catch {
    return "unsupported";
  }
}
