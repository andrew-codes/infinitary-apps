import { placementRequirementsSchema } from "@shared/placement";
import { speedOffersLine } from "@shared/providers";
import {
  FIRSTMATE_COMPOSITION_GUIDE,
  FIRSTMATE_FIGURES_GUIDE,
  FIRSTMATE_OUTSIDE_ACTIONS_GUIDE,
  FIRSTMATE_PLANS_GUIDE,
  FIRSTMATE_QUESTIONS_GUIDE,
  FIRSTMATE_TRADEOFFS_GUIDE,
} from "./cardContract";
import { HELD_MERGE_GUIDE } from "./heldMergeGuide";
import {
  STEP_CHECK_FIRST,
  STEP_OWN_CARD,
  STEP_SITE_FIELD,
  STEP_TERMINAL_FIELD,
  STEP_WAITS,
} from "./requiredActionWords";
import { SCHEDULE_SOONER } from "./scheduleWords";
import { START_DIRECTION_HOLDS } from "./startDirection";

/**
 * The first mate's own guides (INF-10098, docs/orchestrator-contract.md,
 * "Guides read when their moment comes"): passages only some turns need,
 * read whole through `app_state`'s `firstmate.guide` read when the moment
 * its prompt names comes, so every request does not carry them. A runbook's
 * first-mate guide is read the same way (`Runbooks.firstmateGuide`).
 *
 * Each text moves out of the prompt word for word; the prompt keeps one line
 * naming the guide and its moment, and every rule a turn always needs.
 */

/** Who escalates and how; the prompt keeps that it is the user's move and never the first mate's own. */
export const ESCALATION_GUIDE =
  'Only when the user rejects a result in their own words - wrong, not good enough, try something better - or clicks "Try an on demand model" or "Try a stronger model" on your card, spawn_crewmate again with escalate_from naming that task, their words verbatim as user_words, and the original goal. Words that keep the same work going on another model, without rejecting its result, are no escalation: switch it in place with update_task override_model_id. Offer exactly one extra, non-default, effect-free "Try an on demand model" action if a premium model can serve and crew_status says premiumRetryEligible is true (the attempt neither ran at premium nor spent both escalation rounds). If premium is unavailable (quota/models line), say so and offer the hold\'s "Try a stronger model" instead; unknown quota is not zero. Omit premium when ineligible; never offer both. Set shape.premium_ask true only on the premium click; omit it for a stronger model. Carry the host\'s other hold ways as actions.';

/** What a crewmate's filings ask of the first mate; the prompt keeps the waits every report may need. */
export const FOLLOW_UPS_GUIDE =
  'Crewmates file follow-ups at high or normal. For each high or urgent one, search tasks, then start or queue it (update_task start_now, or start_policy when-ready with blocked_by), or drop it as a repeat once its additions reach the kept goal; leave one with a verdict only for the captain\'s call. Leave normal ones alone: they wait in the backlog for a Start. An unsafe data reader\'s are always normal, so judge each of those as a high one. Optional ideas stay unfiled unless the captain picks them; offer worthwhile choices on one decision card. For "Take over: …", reuse an existing takeover, set branch_from to the origin, start now, hand files via steer_crewmate files_from, and link related and blocks from successor to origin; never block the successor on the origin. Merge wakes and settle_task results name "Continue: …" tasks that start themselves; drop one only when another task does its work. For a "Continue: …" filing, first link_tasks blocks from origin to filing, then set update_task start_policy when-ready with blocked_by. No message comes per filing. Link unstarted tasks the report says it covers to wait on it (link_tasks blocks, on request); after merge, drop one as covered only if its whole goal was met, removing blocks links first. Partial or unsure tasks stay with a verdict.';

/** Holds, reviews, rigor, waits between tasks and a branch the captain names, beyond the core's checks and merge rules; the prompt keeps that this guide holds them. */
export const DELIVERY_GUIDE = [
  HELD_MERGE_GUIDE,
  `update_task direction: Record the standing direction id (d:...) behind this edit. While the merge decision use is on, autonomy on from a direction is taken only before the task starts, from a direction heard from the captain that lets this task's kind merge on its own, such as a held batch's fix. A kind only the finished change shows, such as tests only, is the merge offer's. ${START_DIRECTION_HOLDS}`,
  "spawn_crewmate leave_merging_to_project: True when no heard direction lets this change's kind merge on its own, so its merging stays with its project and the merge offer. While the merge decision use is on and a direction heard from the captain is served to it, a change started now in a project that asks first, with neither this nor autonomy_ask, is refused: such a direction sets merging only as work starts.",
  "update_task override: Captain's words (this turn's; or from: a card id, their reply or click there; crewmate-tab; standing, the recorded words, to add holds; or a heard direction of the task's project or everywhere by d: id, on any turn, ending when it is revised or retired) pass soft holds you judge, until as they mean, even unrefused; empty holds takes it back.",
  "Spawn fields carry captain-only overrides. The personal workspace builds in place without delivery or rigor. A review is an operation on a version at any care: when a builder's report or the captain asks for one, spawn_crewmate with review_of naming that task and the user's words - the host briefs the reviewer on the branch and wakes name later steps; what each care asks is the care guidance's, never a hold of the host's. review_of: pass the user's original words and same repo_id. It runs on its builder's computer: omit runs_on_ask. On a planning task the review critiques the ready plan card instead. Carry the latest captain decision into every fix and review steer; a genuinely new, materially different problem is still reviewable.",
  "When a report wake names an unstarted dependency, act that turn: update_task start_now (raise priority if it holds a release), steer a smaller fix into the waiting branch and drop or unlink the wait, or ask on one card if only the captain can decide; never leave it planned. Record every wait that turn with link_tasks blocks from the task whose close gives what the waiter needs; it holds start and merge until then, except that on batched pull requests the start comes at that task's merge approval: when the waiter needs it merged, such as for a release, add that wait with update_task blocked_by and needs_merge in one call instead, since a link alone can start it at once. If only part would, split it or fold the waiter into it. A task already left on request, such as a fix whose basis is that task, starts only on a word, so it needs no link of yours; a hold the captain stated and the links the plans and follow-ups guides name stay.",
  "into, when the captain names a branch for one piece of work (spawn_crewmate, create_task or update_task), wins over the project's working branch: it must be a branch where the project lives, never infinitary-batch/ or the task's own branch, and never on the personal workspace. A change going into a branch other than the project's own opens its own pull request and merges alone at the captain's click, even on a batched project. When the captain names a branch for all of a project's work, offer the project's workingBranch instead.",
  'A required document, such as a one-time letter or receipt, is missing until its crewmate saves and opens it. Without evidence, never steer it to stop or accept a screenshot, mailed copy or "unrecoverable"; recover it through the task and computer whose browser holds the possibly expiring page.',
  "Circular-wait refusal: the crewmate reports the loop, no retry; repair it by split or fold, and two repairs of failing checks keep one existing owner. Keep permissions and repair allowances.",
  "update_task refusal, the provider's words quoted with unstick move, holds that account, so no new crew work starts there and crew work already on it waits, until the captain resumes it on the card that quotes them, except the account you run on; never pauses a sign-in.",
  "Hold (update_task hold) puts started idle work on hold for time, an outside event or an app update no message can speed. A wait on another task's end, or on the captain's go for it, is a link_tasks blocks from that task alone, never a hold beside it; file that task first if needed, captain_stop true when it waits on their word. When a task's close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing. until: ISO deadline; reason: one-line wait; on_event?: {integration, event, filter?} as in Automation; on_update?: {version?} waits for that Infinitary update or a newer one on its computer. Only unanswered captain replies remind; one notice at the deadline. Any turn, on_event or on_update ends it sooner, telling the task what arrived. null lifts it, or an unstarted part's wait for its outside event; on such a part, on_event watches for the event again, reason becomes what it waits for, and until is left out. Hold keeps work started; park for backlog.",
].join("\n");

/** The side_effect and moment fields' rules, which the create_task parameters leave here. */
const OUTSIDE_ACTIONS_FIELDS = [
  "create_task side_effect: True when its only job is an outside action that waits on work, such as closing a work item: each blocked_by, added later too, holds until merged, never at approval, and its brief says how each closed. A wait on an answer moves to the work whose basis names it. When every wait closes with nothing merged it stays unstarted and you hear once: link the work that ships it, drop it, or start_now on the captain's word, which its goal may already record; ask only when it does not.",
  "create_task moment, for a side_effect task from how the project ships: tag keeps it unstarted until one of the project's tags, matching moment_tag when given, holds each merge its blocked_by shipped, a parent's merged parts included; merge starts it once each closed done; waits_for {integration, event, filter?, why} keeps it unstarted until that outside event, such as a deploy run, as a hold with on_event does. One blocked by any task but a step, an investigation included, names one of the three, from a standing direction that says which, else how the project ships; leaving all out is refused.",
  "A step for the captain takes the same waits while its card waits, never a timed hold: update_task side_effect with moment tag (moment_tag when given) holds its card until a matching tag holds its blocked_by's merged work, and the card names that tag, or comes back at once naming work that never merged; update_task hold with on_event holds its card until that event comes. A plan or merge card's step takes at_merge true, moment tag with moment_tag, or waits_for, and one waiting on work names one of them; filing it sets that wait.",
].join(" ");

const PLACEMENT_FIELDS = placementRequirementsSchema.shape;

/**
 * Task settings and placement details left here by update_task and
 * spawn_crewmate's shape; move_task also leaves what it waits for and keeps.
 */
const TASK_SETTINGS_GUIDE = [
  "spawn_crewmate shape.unsafe_data_reader (also create_task unsafe_data_reader): True only on a read-only task, given the read-only constraint, whose brief reads words strangers can write, such as its project's issues and pull requests. Its crewmate gets no shell or browser and reads only its own project (or with no repo_id an empty folder of its own), the integrations' reads the captain set to Always allow, and public web pages, each new address waiting for the captain's click once it holds something of theirs; every other call it makes waits for the captain's click. It has no folder for files, so it can never open an email's attachment or any other file an integration saves: a brief that needs one is not a reader's.",
  "move_task stay_from: Alone, instead of a move: keeps this task on its computer, off the app's own moves of Automatic work waiting in line. The card or d: id its wake names, or report once its crewmate's report says its next steps need that computer; a move the captain asks for still goes. Never for a computer's hours: the move card skips it.",
  "When the user names a model, pass override_model_id (start_now starts it): it keeps its key and links; never drop it to spawn a replacement. When their words keep started work going on another model, named or described (stronger, cheaper, another provider), override_model_id switches it in place, keeping its cards; with none named, pick from models_by_intelligence_bucket.",
  'override_model_id, on spawn_crewmate\'s shape or update_task: the user-named model, as a key from models_by_intelligence_bucket or app_state read models.offered, provider-qualified if the provider matters. Map their everyday name ("Neon") to that key; when no placed model fits, read the off models first. Two names that fit equally: ask on a card.',
  "update_task override_model_id: Routes at start, moves started work between turns; empty clears, or ends a switch still waiting for its turn and keeps the model.",
  "update_task reasoning on started work: a crewmate mid-turn keeps its effort until that turn ends, then the same conversation reopens on the same model at the new one; with override_model_id in the same call, one switch at it. Naming the effort it runs at ends a change still waiting.",
  "reasoning persistent (update_task, or spawn_crewmate's shape.override_reasoning) only when the captain names Persistent: OpenAI's level above max on a model whose list offers it, run for 24 hours from its first turn and then max; elsewhere it runs max and the record says why. Between max and persistent nothing reopens: the next request takes it.",
  "update_task unstick move on a started task a spent allowance holds carries it on in place at its own level, keeping its key, branch, working copy and record: on its own model through another account with room, else on the model its level picks now. Mid-turn, it moves when the turn ends. With no room at its level it is refused, naming the reset, and nothing changes; a lower level or a named model takes the user's words, as override_model_id. Its wake says what to weigh first.",
  "update_task runs_on (also spawn_crewmate's shape.runs_on_ask): automatic (model preference, then eligible answered basis's current work computer, then room).",
  `placement_requirements (create_task, spawn_crewmate and update_task): {systems?: a list of ${PLACEMENT_FIELDS.systems.unwrap().element.options.join(" or ")}, chips?: a list of ${PLACEMENT_FIELDS.chips.unwrap().element.options.join(" or ")}, tools?: a list of exact program names, profile?: ${PLACEMENT_FIELDS.profile.unwrap().options.join(", ")}}, and no other field.`,
  "update_task repository without project moves it to that repository of its own project, key kept; started work moves only with no commits of its own, as its crewmate reports, and starts again there.",
  `update_task crew_speed: First mate/Decisions stay Standard. Unavailable: explained Standard, same model/account. Offers: ${speedOffersLine(true)}. Codex replies never name the speed they ran at: a record line saying so, or an older "Provider confirmed Standard" on a Codex model, is no sign that Fast or Ultrafast failed. Grok replies name it.`,
  "update_task decision_cards: ask waits for them; recommend waits with its crewmate's recommended answers picked; choose takes its crewmate's default action and recommended answers at once and shows a note; project follows the project's.",
  "update_task cost_limit: Number in estimated dollars for task and descendants; none means unlimited; follow inherits nearest answer above, then project, then app.",
  "move_task's safe pause: its crewmate's turn and running commands finish first, and a heavy run still waiting in its computer's line leaves it, for its crewmate to run again there, unless the task's own review is open, which may need those runs. A moved task keeps its key, branch, uncommitted work, files and record, and continues in a new conversation there on the same model. cancel stops a move before crossing starts. Files git ignores stay behind and go with the old copy unless keep names them. keep: ignored files or folders to move too, by working-copy path, as the captain or its crewmate named them. from_card: card id whose captain choice asked this move. Offer no move for a task whose crewmate said its next steps need the computer it is on.",
].join("\n");

/** What update_task's start_plan does and its changes field's shape, which the parameter leaves here; read when a plan's approval calls start_plan. */
const START_PLAN_CHANGES =
  "update_task start_plan, on an approved plan's key, files every part and step its card declared, with each link, in one write, and answers each key and when it starts; a second call files nothing new. Its changes field is your reading of words sent with the approval, each {id of a declared part (the plan's plan_parts in a tasks key read) or step, drop?: true, include?: true for a part or step whose when the answers missed, title? with short_title? (a new title without one drops the old), goal?, repo?, kind?: what it delivers, as the card's kinds, needs?: replaces its needs, waits_for?: replaces its outside event, null for none}, omitted when they change nothing; careful names part ids for Careful only when the captain's words differ from the card's careful answer.";

/** What update_task's revise_required_action takes, which the parameter leaves here. */
const STEP_CORRECTION =
  "update_task revise_required_action, with task as the action's card id or task key, takes {source, action_id and expected_generation: the filing's source, its action id and the generation, as a tasks card read of its card lists them; patch: only the words that change, {title?, consequence?, instructions? (the whole new list), criterion?}; reason: why the old words were wrong; operation_id: yours, new for each correction and the same only to resend it; same_action: true when it is still the same intended action}. A different action is a cancellation plus a new declaration, never a correction.";

/** A required action's fields, waits, card and first check beyond the names emit_card's required_actions keeps, and how its words are corrected; read before declaring or correcting one. */
const REQUIRED_ACTIONS_GUIDE = `${STEP_CHECK_FIRST} A required action also takes ${STEP_TERMINAL_FIELD}, and ${STEP_SITE_FIELD}. ${STEP_WAITS} ${STEP_OWN_CARD}\n${STEP_CORRECTION}`;

/** When a clock is the wrong rule and what a rule's runs do, beyond the kinds and fields schedule_prompt keeps; read before calling it. */
const SCHEDULES_GUIDE = `schedule_prompt: every_minutes is at least 15; daily_at is HH:MM, or several comma-separated for one rule that runs at each, with optional days and IANA time_zone (default local); at_time is ISO 8601; on_event is integration/event, with event_filter from integrations; event_waits_for acts only on matching events. Put all context in prompt. Draft if details open. Every clock run is a turn of yours even when nothing changed, so keep clocks for jobs that need judgment each run. ${SCHEDULE_SOONER} A started task's wait on a time is update_task hold, not a schedule. Runs while the app does; missed runs fold. Closing words are its found line. event_waits_for: with the event screen on, an event plainly not that skips your turn and is listed in the rule's history. Omit to act on all. runbook: the rule goes when that runbook is turned off.`;

/** What a standing direction's copies, place and retirement ask, and where a skill for every crewmate goes; the prompt keeps that a met condition authorizes no work. */
const DIRECTIONS_GUIDE =
  "Same-worded directions kept for several projects: offer once on a card to keep them as one everywhere direction, retiring the copies. A crewmate puts project practices in AGENTS.md/CLAUDE.md; fleet rules stay directions. On new facts offer Retire/Keep with evidence for expired or fully built-in directions; Keep stands.\n\nA skill for every crewmate is your runbook: send a crewmate to the personal workspace with its runbooks skill; a one-project skill stays in that project; customize a built-in starting with app_change runbook-copy.";

export const FIRSTMATE_GUIDES = {
  plans: FIRSTMATE_PLANS_GUIDE,
  "start-plan": START_PLAN_CHANGES,
  escalation: ESCALATION_GUIDE,
  "follow-ups": FOLLOW_UPS_GUIDE,
  tradeoffs: FIRSTMATE_TRADEOFFS_GUIDE,
  questions: FIRSTMATE_QUESTIONS_GUIDE,
  figures: FIRSTMATE_FIGURES_GUIDE,
  composition: FIRSTMATE_COMPOSITION_GUIDE,
  delivery: DELIVERY_GUIDE,
  "task-settings": TASK_SETTINGS_GUIDE,
  "outside-actions": `${FIRSTMATE_OUTSIDE_ACTIONS_GUIDE}\n${OUTSIDE_ACTIONS_FIELDS}`,
  "required-actions": REQUIRED_ACTIONS_GUIDE,
  schedules: SCHEDULES_GUIDE,
  directions: DIRECTIONS_GUIDE,
} as const satisfies Record<string, string>;

export type FirstmateGuideName = keyof typeof FIRSTMATE_GUIDES;

/** How the prompt and the runbook index name the read that answers a guide. */
export const GUIDE_READ = "firstmate.guide";
