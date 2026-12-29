/**
 * The lines macOS's privacy log prints for one request for a device, made up
 * with the shape of real ones (docs/macos-privacy.md): the fields, their
 * order and the system daemon that asks for the program are the log's; every
 * name, path and number is invented.
 */
export type CaptureRequest = {
  request: string;
  service?: string;
  preflight?: boolean;
  /** The program asked macOS itself, so its lines name it as `requesting` alone; otherwise a system service asked about it. */
  asksItself?: boolean;
  responsible: number;
  /** The app that started the program has ended: macOS holds the program responsible for itself, beside that app's file. */
  startedBy?: string;
  accessing: number;
  program: string;
};

const logged = (eventMessage: string) =>
  JSON.stringify({ subsystem: "com.apple.TCC", category: "access", eventMessage });

const process = (pid: number, path: string, startedBy?: string) =>
  `TCCDProcess: identifier=${(startedBy ?? path).split("/").at(-1)}, pid=${pid}, auid=501, euid=501, ${startedBy ? `responsible_path=${startedBy}, ` : ""}binary_path=${path}`;

export function captureContext(request: CaptureRequest): string {
  const { service = "kTCCServiceMicrophone", preflight = false } = request;
  return logged(
    `AUTHREQ_CTX: msgID=${request.request}, function=TCCAccessRequest, service=${service}, preflight=${preflight ? "yes" : "no"}, query=1, client_dict=(null), daemon_dict=<private>`,
  );
}

export function captureAttribution(request: CaptureRequest): string {
  const app = request.startedBy ?? "/Applications/Example.app/Contents/MacOS/Example";
  const held = request.startedBy ? request.program : app;
  const program = process(request.accessing, request.program);
  const asks = request.asksItself
    ? `requesting={${program}}`
    : `accessing={${program}}, requesting={${process(210, "/usr/sbin/exampled")}}`;
  return logged(
    `AUTHREQ_ATTRIBUTION: msgID=${request.request}, attribution={responsible={${process(request.responsible, held, app)}}, ${asks}, },`,
  );
}

/** macOS's `authValue`: 0 refused, 1 not decided, 2 allowed. */
export function captureResult(request: string, authValue: 0 | 1 | 2): string {
  return logged(
    `AUTHREQ_RESULT: msgID=${request}, authValue=${authValue}, authReason=2, authVersion=1, desired_auth=0, error=(null),`,
  );
}

/** macOS puts its question on the screen: the shape is `folder-questions.ndjson`'s. */
export function capturePrompting({ request, service = "kTCCServiceMicrophone" }: CaptureRequest) {
  return logged(`AUTHREQ_PROMPTING: msgID=${request}, service=${service}, subject=Sub:{example}, `);
}
