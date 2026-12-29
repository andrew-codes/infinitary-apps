export declare const SIGNING_JOB: string;
/** The checked zip's artifact name, which ends in the attempt that made it. */
export declare const ZIP_ARTIFACT: RegExp;
/** Waits for the signing job's checked zip in run `runId` and answers its artifact id. */
export declare function findSignedZip(options: {
  github: unknown;
  repo: { owner: string; repo: string };
  runId: number;
  pauseMs?: number;
  pause?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}): Promise<number>;
