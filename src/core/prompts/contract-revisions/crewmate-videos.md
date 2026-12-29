# Crewmate videos

The captain asked whether crewmates could make videos as a built-in capability, the way they make pictures, and approved INF-19575's plan: through a Grok subscription only, with the Video generation switch starting on and the full model the standard choice.
A crewmate is now served a `generate_video` tool that makes one short MP4 through the person's Grok subscription and saves it as a new file in its working copy or task folder (`GENERATE_VIDEO_TOOL`, `src/core/pi/generateVideoTool.ts`; `docs/video-generation.md`).
It is served, with one line in the crewmate's instructions, only while the switch is on and the crewmate's computer has a Grok subscription that is on; the allowance is read at each call, and no request leaves below 10% of it.
The model is the person's choice in Settings and never the crewmate's, so the tool takes no model.
The first mate's own tools and prompt are unchanged.

## Served sentence ledger

- Added (tool description, crewmates served the tool): Make one short MP4 through the person's Grok subscription (xAI) and save it as a new file, with one still beside it as a JPEG for a card's poster. Only the prompt and the starting picture you name leave your conversation, to xAI. It counts on their allowance by the second and by quality, so ask for the shortest and smallest that does the job. It can take 10 minutes; an answer that names a request is collected by calling again with it.
- Added (tool parameters, crewmates served the tool): the descriptions of `path`, `prompt`, `still`, `seconds`, `shape`, `quality`, `sound` and `request`.
- Added (tool answers, crewmates served the tool): `generate_video made "<path>" with Grok:` with its length, size, cost, three pictures and the path of the one saved for a poster; `generate_video has no video yet:` with how the request stands and its name to call again with; `generate_video made nothing: <reason>.` with fixed reasons for a refused path, picture or length, the switch, account, plan, meter and one-at-a-time rules, a home out of reach, an earlier video of the task's own that is not fetched yet, and each failure the request meets.
- Added (crewmate instructions, crewmates served the tool): You can make short videos with your `generate_video` tool, through the person's Grok subscription and counted on its allowance, where one can cost dozens of times what a picture does: make one only when the work needs a video, and look at its pictures before you use it.
- No sentence is altered or removed.

This adds about 400 tokens to a served crewmate's tool list and about 60 to its instructions, and changes no first mate fixed context.
