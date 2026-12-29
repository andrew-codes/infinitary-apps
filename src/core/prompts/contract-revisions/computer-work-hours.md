# Computer work hours

INF-16603's plan, part 1, which the captain approved: each computer that runs work holds its own hours for the work Automatic places, a setting the app checks itself whichever decision model answers.
The captain's words: "I should be able to tell you which hours I want a machine to take work, and then you, first mate, should go set it in my settings".

What the first mate is now told:

- The new `device-hours` action line (its one home) says to set a computer's hours, or this computer's with deviceId "this", whenever the captain says when a computer should take work, and never to save a standing direction, pin a task with runs_on or keep one in a line for them.
- `AUTOMATIC_READS_NO_HOURS`, the context line served while Automatic reads no hours in directions, now tells the first mate to apply a direction about where work runs with runs_on, and no longer to apply one about when with start_policy: a computer's hours are its device-hours setting.
- `update_task`'s `runs_on` and `move_task`'s `stay_from` each add one sentence: never pin, or keep, for a computer's hours.
- A device's brief in the devices list now carries its `workHours` in English.

The served sentences it adds, from `node scripts/served-sentences.ts` (it marks none removed or altered):

- tool move_task · stay_from: Never keep for a computer's hours: the move card already leaves out a computer outside its device-hours.
- tool update_task · runs_on: Never pin for a computer's hours: set its device-hours.

`AUTOMATIC_READS_NO_HOURS` is a context line served only while Automatic reads no hours, so the script, which reads the fixed text, does not list it.
It read "Automatic reads no hours in these directions now, so apply one about where or when work runs yourself: update_task runs_on for where, start_policy on-request for when." and now reads "Automatic reads no hours in these directions now, so apply one about where work runs yourself with update_task runs_on. A computer's hours are its device-hours setting, which Automatic follows: never a runs_on pin, start_policy or keep for them."

The new words cost about 220 tokens of the first mate's fixed context, counted at four characters a token, most of them the device-hours action line.
