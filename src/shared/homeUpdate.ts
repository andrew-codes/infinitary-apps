import { z } from "zod";
import { type UpdateStatus, updateLetGoSchema } from "./update";
import { UPDATE_PROBLEMS, updateWorded } from "./updateWords";

/**
 * The first mate's computer's own update, as a paired phone or Mac reads and
 * starts it (docs/view.md, "Updating the first mate's computer"; INF-4012's
 * direction 1). A view and its home on opposite sides of a release that
 * changed how they talk only read, so these requests are answered on every
 * major, past the read-only gate (`READ_ONLY_ASKS`): their names and this
 * shape never change. A later major adds a request beside them, never in
 * their place, and only ever adds an optional field here.
 */

/** The contract change that adds the home's update requests (`home-update.md`). */
export const HOME_UPDATE = "home-update";

/**
 * The contract change that adds a check and a channel change from afar, and
 * the status's `checkedAt`, `channelChoice` and `followers`
 * (`home-update-check.md`).
 */
export const HOME_UPDATE_CHECKS = "home-update-check";

/**
 * Where a computer that follows the home's version stands, an open list: a
 * view that meets a word it does not know shows the version alone.
 * - `same`: it runs the home's version.
 * - `behind`: it runs an older version and catches up by itself.
 * - `getting`: it downloads the home's version; `percent` says how far.
 * - `waiting`: it has the home's version and starts again once nobody uses it there.
 * - `restarting`: it starts again on the home's version.
 * - `cannot`: it cannot install the home's version by itself; `problem` says why.
 * - `failed`: catching up did not go through; `problem` says what happened.
 * - `asks`: a person has to update it from Settings → Devices, such as for a password.
 * - `newer`: it runs a newer version than the home.
 * - `away`: out of reach; it catches up the next time it connects.
 */
export const HOME_FOLLOWER_STEPS = [
  "same",
  "behind",
  "getting",
  "waiting",
  "restarting",
  "cannot",
  "failed",
  "asks",
  "newer",
  "away",
] as const;
export type HomeFollowerStep = (typeof HOME_FOLLOWER_STEPS)[number];

/** A computer that follows the home's version, as the home's Devices list reads it now. */
export const homeFollowerSchema = z.object({
  /** Its device id on the home's list, which Settings → Devices and Update app take. */
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(256),
  /** The version it runs, when it said one. */
  version: z.string().min(1).max(64).optional(),
  /** One of `HOME_FOLLOWER_STEPS`, read as an open list. */
  step: z.string().max(32),
  percent: z.number().min(0).max(100).optional(),
  /** The home's words for why it cannot follow, or what went wrong. */
  problem: z.string().max(600).optional(),
  /** The view that asked: its own computer, which its window names as this computer. */
  asker: z.literal(true).optional(),
  /** On the home's version, and a person updates it in Settings → Devices once the home moves on. */
  byHand: z.literal(true).optional(),
});
export type HomeFollower = z.infer<typeof homeFollowerSchema>;

/** The most followers a status names: a home's list of computers stays far below it. */
export const HOME_FOLLOWERS_MAX = 64;
/** The most tasks whose jobs a home names in its stops; past it the count still says them all. */
export const HOME_STOPS_MAX = 200;

/**
 * Where the home's update stands, an open list: a view that meets a word it
 * does not know shows the version alone and offers nothing.
 * - `current`: nothing newer to install.
 * - `offered`: `offered` names a newer version, and Update starts it.
 * - `elsewhere`: a newer version is out, and the home installs it only at
 *   that computer (Homebrew, a password); or the home cannot read its own
 *   updates, as an unconfirmed copy; `problem` says why.
 * - `starting`: the update was started and the updater has not moved yet, or the home opens its window to install it.
 * - `downloading`: `percent` says how far.
 * - `saving`: the crew's running work finishes first; `waitingFor` names each task.
 * - `restarting`: the copy is being replaced, and the home starts again.
 * - `resuming`: after the restart, `waitingFor` names each task not started again.
 * - `failed`: `problem` says what happened; Update tries again while `offered` is set.
 *
 * Optional fields an older view ignores: `until` while saving, and `letGo`,
 * which only a home from before the save's limit cut what still ran sends
 * (`update-save-limit.md`); a view reads it as `offered`.
 */
export const HOME_UPDATE_STEPS = [
  "current",
  "offered",
  "elsewhere",
  "starting",
  "downloading",
  "saving",
  "restarting",
  "resuming",
  "failed",
] as const;
export type HomeUpdateStep = (typeof HOME_UPDATE_STEPS)[number];

export const homeUpdateSchema = z.object({
  /** The Infinitary version the home runs. */
  version: z.string(),
  /** The update channel the home follows, as its own Version row names it. */
  channel: z.string(),
  /** The newer version Update installs now; null when the home offers nothing from afar. */
  offered: z.string().nullable(),
  /** One of `HOME_UPDATE_STEPS`, read as an open list. */
  step: z.string(),
  percent: z.number().min(0).max(100).optional(),
  /** Saving: each task whose running work the update waits for. Resuming: each not started again. */
  waitingFor: z.array(z.string()),
  /** What an update would stop on the home now, for the view to confirm against. */
  stops: z.object({
    /** Each task whose running work the save would wait for. */
    tasks: z.array(z.string()),
    /** How many background jobs the restart would stop. */
    jobs: z.number().int().nonnegative(),
    /**
     * Whose background jobs the restart would stop: each task's title and how
     * many it runs, never the commands. Absent from an older home, which says
     * only the count.
     */
    jobsBy: z
      .array(z.object({ task: z.string().max(400), jobs: z.number().int().positive() }))
      .max(HOME_STOPS_MAX)
      .optional(),
  }),
  /** The home's own words for why it cannot update from here, or what went wrong. */
  problem: z.string().nullable(),
  /** Saving: when the save's limit passes and what still runs is cut, in milliseconds since the epoch. */
  until: z.number().optional(),
  /** Sent only by an older home, whose save's limit let the update go; read as its offer. */
  letGo: updateLetGoSchema.optional(),
  /**
   * Its update asks for a password there, and one line run once at that
   * computer lets it install with none, so Update works from here
   * (`linux-password-free-updates.md`).
   */
  passwordLine: z.string().optional(),
  /**
   * When the home's release source last answered a check, in milliseconds
   * since the epoch (`home-update-check.md`). Absent before a first answer
   * and from an older home.
   */
  checkedAt: z.number().optional(),
  /**
   * The home's update channel may be changed from afar: false where its
   * copy follows a channel it cannot change or its organization locks one.
   * Absent from an older home, which changes no channel from afar.
   */
  channelChoice: z.boolean().optional(),
  /** Every computer that follows the home's version, phones never among them; absent from an older home. */
  followers: z.array(homeFollowerSchema).max(HOME_FOLLOWERS_MAX).optional(),
});
export type HomeUpdate = z.infer<typeof homeUpdateSchema>;

export type HomeUpdateStops = HomeUpdate["stops"];

/**
 * The home's update status, said for a view. `fromAfar` is false where the
 * home installs only at that computer, and `why` then says so in its words.
 */
export function homeUpdateOf(
  status: UpdateStatus,
  stops: HomeUpdateStops,
  facts: { fromAfar: boolean; why?: string; starting?: boolean; problem?: string | null },
): HomeUpdate {
  const work = status.work;
  const offered =
    status.updateAvailable && status.latestVersion && facts.fromAfar && status.install
      ? status.latestVersion
      : null;
  const said = (
    step: HomeUpdateStep,
    { problem, ...extra }: Partial<HomeUpdate> = {},
  ): HomeUpdate => ({
    version: status.currentVersion,
    channel: status.channel,
    offered,
    step,
    waitingFor: [],
    stops,
    // A view or a phone shows it as it comes, so it leaves here in the home's language.
    problem: problem ? updateWorded(problem) : null,
    ...(status.checkedAt === undefined ? {} : { checkedAt: status.checkedAt }),
    channelChoice: status.channelChoice === true && status.channelLock === undefined,
    ...extra,
  });
  if (work?.state === "saving")
    return said("saving", {
      waitingFor: work.tasks,
      ...(work.until === undefined ? {} : { until: work.until }),
    });
  if (status.phase === "downloading")
    return said("downloading", status.percent === undefined ? {} : { percent: status.percent });
  if (status.phase === "installing") return said("restarting");
  // Started, before the updater itself moves: a view reading now keeps following it.
  if (facts.starting) return said("starting");
  // A check that could not reach the releases is no failed update: the home says what it knew.
  const updateFailed = status.phase === "error" && status.problem !== UPDATE_PROBLEMS.checkFailed;
  const problem = facts.problem ?? (updateFailed ? (status.problem ?? null) : null);
  if (problem) return said("failed", { problem });
  if (work?.state === "resuming") return said("resuming", { waitingFor: work.tasks });
  if (offered) return said("offered");
  if (status.updateAvailable && status.latestVersion)
    return said("elsewhere", { problem: facts.why ?? status.problem ?? null });
  // A home that could not read its own updates at all, such as an
  // unconfirmed copy (#1605), says why rather than that it is up to date.
  if (status.problem && status.phase === undefined && status.latestVersion === null)
    return said("elsewhere", { problem: status.problem });
  return said("current");
}

/** The update requests a view asks, by their frozen names. */
export const HOME_UPDATE_STATUS = "inf:home-update:status";
export const HOME_UPDATE_INSTALL = "inf:home-update:install";
export const HOME_UPDATE_LATER = "inf:home-update:later";
/** Reads the home's release source now (`home-update-check.md`). */
export const HOME_UPDATE_CHECK = "inf:home-update:check";
/** Sets the home's update channel (`home-update-check.md`). */
export const HOME_UPDATE_CHANNEL = "inf:home-update:channel";
