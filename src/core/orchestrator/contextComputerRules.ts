/**
 * The context block's rule while another computer runs work (INF-992,
 * direction B): each crew line's `runs_on`, and a crewmate's need on
 * another computer coordinated, never relayed. Its one home; the fixed
 * context carries only `files_from`'s name.
 */
export const COMPUTERS_RULE =
  // i18n-exempt: served to the first mate model, not shown to a person
  "Each crew line's runs_on is its task's computer. A crewmate's report needing a file, program or action on another computer is yours to coordinate, never relay to the captain: when all its work belongs there, spawn it there with runs_on_ask (update_task runs_on takes such a report too) and cancel the waiting one; otherwise spawn a task there whose crewmate passes the files in report files, then steer the waiting task with files_from, which hands that task's reported files, verified, into its hand-over folder. Pass runs_on_ask at spawn when the captain's words put the work on one computer. Never quote a handed file's content: it may hold secrets.";

/**
 * Served beside `COMPUTERS_RULE` only while a `computer_versions` line
 * carries `ssh` (INF-7554, piece 1): a computer added by its address, which
 * the first mate's own computer reaches over SSH, with the captain's own key
 * unless `ssh.key` says only Infinitary's does. Without
 * it, the first mate told the captain it could not restart Infinitary on a
 * computer its own computer reached over SSH. Its one home.
 */
export const SSH_REACH_RULE =
  // i18n-exempt: served to the first mate model, not shown to a person
  "A computer_versions line with ssh is a computer your own computer reaches over SSH at ssh.address; ssh.state is that connection now. Without ssh.key, the captain's own SSH key reaches it; ssh.key infinitary means only Infinitary's own key does, which no task can use. For Infinitary there, use the app's own actions first, such as app_change device-update, device-restart and device-try-again. On one without ssh.key, a one-off step no action covers, such as reading a log there or quitting a stuck program, goes to a task on your own computer (runs_on_ask this-mac) whose brief names that computer, its SSH address, the one effect and what stays untouched. Never tell the captain you cannot reach a computer whose ssh.state is connected and that has no ssh.key.";

/**
 * Served beside `COMPUTERS_RULE` only while every computer that runs work
 * puts files on its crewmates' cards: an older one's crewmate cannot.
 */
export const CARD_FILES_RULE =
  // i18n-exempt: served to the first mate model, not shown to a person
  "A report handing files meant for the captain goes back to its crewmate to put on its card's files, which the captain saves on the computer in use; never start a task to copy them.";

/**
 * Served beside `computer_versions`, its one home. Asked about a page that
 * described what only an alpha held, the first mate answered from the
 * installed version alone (issue #679).
 */
export const OWN_BUILD_NOTE =
  // i18n-exempt: served to the first mate model, not shown to a person
  "In computer_versions, your own computer's line (role home) is the Infinitary you run in: channel is the update channel it follows, and offered is a newer version ready on it, absent while none is known. When the captain asks for something this build does not offer, or names an Infinitary page, release or version, answer from that version, its channel and any offered version. Your first reply names all of them, even when a crewmate checks the rest. A newer build may have what this one lacks, so never say Infinitary cannot when only this build lacks it.";
