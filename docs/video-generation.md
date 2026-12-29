# Video generation

A crewmate makes a short video its work needs,
such as a launch clip or a moving background,
with its `generate_video` tool:
xAI's Grok Imagine through the person's Grok subscription,
counted on that subscription's allowance.
The Video generation list in Settings > Intelligence, after Image generation, has one row, Grok, with a switch and the model every video is made with.

## The list

The row shows only while a Grok subscription sign-in that is on is connected,
here or on a computer that runs work;
a Grok API key,
which xAI bills per video in dollars,
never shows it or makes videos.
The switch starts on.
The model is the person's choice,
never the crewmate's:
Grok Imagine Video 1.5,
which is standard,
or its Lite version,
each with xAI's listed price for a second at 720p (`VIDEO_PRICES`,
`src/shared/videoGeneration.ts`).
Tab reaches the switch and the model; Space turns the switch.
The arrow keys change the model, or on a Mac open its menu, and a typed letter moves to the next model on every system.

`SettingsStore` is the one writer of the choice (`getVideoGeneration`, `setVideoGeneration`) under the key `video-generation`, which keeps only what the person changed.
The renderer reads and writes it through `inf:settings:video-generation:get` and `inf:settings:video-generation:set` (`src/shared/channels/settings.ts`), and `VideoGenerationSection.tsx` draws it.
The phone shows no Video generation list: changing it stays on the computer.

## Which crewmate is served the tool

A crewmate session is served `generate_video`,
and one line saying when to make a video (`CREWMATE_VIDEOS_LINE`,
`src/core/orchestrator/crewSession.ts`),
when it opens and all of these hold (`crewVideos`,
`src/core/orchestrator/crewVideos.ts`):

- the switch is on,
  and the computer the crewmate runs on has a Grok subscription that is on,
  whose Use on takes the task's project (`docs/subscriptions-tab.md`,
  "Use on") and that no refusal for its plan marked (`videoAccountServes`);
- the crewmate is not an unsafe data reader, which writes no file;
- on a computer that runs work, that computer's hello lists the `video-generation` change (`src/shared/contract-changes/video-generation.md`), so an older one is never offered the tool.

A conversation opened again after a restart keeps the tool as it opened with it (`docs/helper.md`, "That computer restarts").

## When a request leaves

A request for a new video leaves only when the switch is on,
the subscription sign-in is on,
its Use on takes the task's project,
xAI has not refused its plan,
its meter was read with at least 10% left,
and no other video is running on it.
`videoRefusal` (`src/shared/videoGeneration.ts`) is that rule, and `generateVideo` (`src/core/video/videoService.ts`) the one place that sends a request:

1. It passes over an account another call here is using, and holds the one it takes until it is done with it, so no second call passes in between.
2. It asks xAI about each earlier request on the account that may still be running,
   and only then reads the account's meter anew,
   from Grok itself,
   with the account's own sign-in,
   so the cost of a video that just ended is in the reading.
3. It reads the switch, the model and the account again, and checks the rule.
4. It keeps a note of the request before it sends it, with nothing awaited between the check and the note.

`src/core/video/videoService.rule.test.ts` runs every combination of these up to two accounts against the real code.

A video of the task's own that is made and that no call has answered with, as after a restart or a stop, comes first:
the call sends nothing and names that request,
and the same call made again starts a new video.

A refusal because xAI's plan does not allow videos marks the account until the app restarts, since a Grok reading names no plan.
Only a limit xAI answers with passes the call to the next Grok account; any other failure is the call's own answer, in fixed words, never xAI's.
A Grok team set to zero data retention is told so: xAI makes videos only for teams that let it keep them.

## One call

The crewmate names a new `.mp4` path in its working copy or task folder and a prompt,
and may name a starting picture,
a length from 1 to 15 seconds,
a shape,
a quality of 480p,
720p or 1080p,
and sound.
Unless named, a video is 6 seconds at 720p with no sound; from a starting picture it takes that picture's shape, so naming both is refused.

The request goes to `https://api.x.ai/v1/videos/generations` (`src/core/video/grokVideo.ts`) and is never sent twice. xAI answers with the request's id,
is asked for it every 5 seconds,
and serves the finished file at an address of its own,
which is fetched without the sign-in and only from xAI's hosts.
The app's own player checks that the file plays (`MediaProbe`) before it is written as a new file, never over one.
The answer names the path, the length, the size and what xAI says it cost, with three pictures: the video's start, middle and end.
The middle one is also saved beside the video as a new JPEG, `<name>-poster.jpg` or the next free number, never over a file, since a card's demo names its poster as a file.

A call waits at most 10 minutes (`VIDEO_WAIT_MS`).
Past that its answer names the request and says how it last stood - still being made,
made but not fetched,
or not known because xAI could not be asked - and calling again with that name and a path collects the same video and starts no new one.
Only the task that sent a request may collect it, on the computer that sent it, and only while the sign-in's Use on still takes the task's project.

`VideoRequests` (`src/core/video/videoRequests.ts`) keeps each request in `video-requests.json` in the app's data folder,
so a restart loses none:
its id,
task,
account,
model,
length and time,
and whether xAI made the video and a call answered with it,
never the prompt.
A request whose answer never came may have started a video nobody can collect, so it holds its account for 10 minutes.
A reading xAI refuses for the request itself,
such as a 400 or a 404,
ends the request and frees its account;
one refused for the sign-in,
the allowance or the moment is asked again (`PASSING_REFUSALS`).
When the file cannot be read or written, nothing is sent.
A request is kept for 7 days.

Only the prompt and the starting picture leave the computer, to xAI.

## Usage and Activity

A video is booked once, when xAI first says what it cost, under the task that asked and on the account and model it ran on (`docs/usage.md`).
A video that task never asks about again is never booked.
Its Activity line reads `Made a video: <path>` once the call's answer says the file was written (`CrewActions`, `src/core/tasks/crewActions.ts`).

## On a computer that runs work

A video is made on the crewmate's own computer, on that computer's own Grok subscriptions, in its own folders; the switch and the model are always the home's.
For a crewmate here the home makes it (`HomeVideos`, `src/core/video/homeVideos.ts`).
On a computer that runs work it is made there (`conversationVideos`, `src/core/helper/besideVideos.ts`), only when the home named `generate_video` among the session's tools.
That computer asks its home `inf:work:video-choice` before each request, reads its own meter, and keeps its own requests and plan refusals; an unanswered ask sends nothing.
What a video there cost is booked at the home with `inf:work:video-usage`.

## Tests

An unpackaged run may name a stand-in for xAI's API in `INFINITARY_GROK_VIDEO_URL` (`grokVideoStandIns`, `src/core/standIns.ts`); no test reaches xAI.
