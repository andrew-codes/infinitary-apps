# A crewmate saves a job's log whole before it pages it

INF-18500's approved plan, part logs-once: 528 tasks read job logs in 37 hours, about 10 pages a log, and 200 of them wrote a paging script of their own.
The home now downloads a finished job's log once, and one new option on the same tool saves it whole.

## What a crewmate now reads

- read_workflow's description says that `save` true with `jobId` saves the whole log as a text file in the task's evidence folder, and to search it there rather than page it.
  Home: the tool's description in `readWorkflowToolFor` (`src/core/pi/forgeTools.ts`).
- The call template shows `[--save]` before `[--limit]` (`src/core/axi/appToolRegistry.ts`).
- The command's answers name `--save` before a page: beside a run's failed job, and before the next page's command (`src/core/axi/appToolAnswers.ts`).

The first mate's prompt and tools are unchanged; it does not hold the tool.
On tools, the description and the new field grow by about 270 characters, about 70 tokens; on commands, the template grows by 9 characters.
