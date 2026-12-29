/**
 * The jobs of a phone or Android run that only check or record its request. Their failure is a refused or unreadable
 * request, such as the repeat guard's refusal (scripts/phone-repeat-request.ts), never a part that failed, so a run
 * that failed in them alone holds no failed part: the repeat guard passes it over, and so does a later request looking
 * for the failed request whose passes it keeps (`lastFailure` in scripts/phone-last-pass.ts).
 */
const REQUEST_JOBS = {
  phone: ["Check phone check request", "Replace an older request of the same phone check", "Replace a covered request for an older version"],
  android: ["Choose the Android journeys (Linux)", "Replace an older request of the same Android check"],
} as const;

export type RequestCheck = keyof typeof REQUEST_JOBS;
export type RunJob = { name: string; conclusion: string | null; html_url?: string };

const FAILED = new Set(["failure", "timed_out"]);

/** The jobs among `jobs` that failed in checking a part, leaving out the request jobs; a job name leads with its trigger. */
export function checkJobFailures(check: RequestCheck, jobs: readonly RunJob[]): RunJob[] {
  const requestJobs: readonly string[] = REQUEST_JOBS[check];
  return jobs.filter(
    (job) => FAILED.has(job.conclusion ?? "") && !requestJobs.some((name) => job.name.endsWith(`· ${name}`)),
  );
}
