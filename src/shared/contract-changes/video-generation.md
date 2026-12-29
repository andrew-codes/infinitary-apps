The core adds the Video generation list in Settings: `inf:settings:video-generation:get` reads whether the list shows, its switch and its model, and `inf:settings:video-generation:set` changes the switch, the model or both.
A computer that runs work serves a crewmate the app's `generate_video` tool when the home names it among the session's tools, and makes each video itself, on its own Grok subscriptions.
The new request `inf:work:video-choice` answers the home's Video generation switch and model, asked before each video; the new request `inf:work:video-usage` books what a video there cost at the home.
A home names `generate_video` only to a computer whose hello lists the change; a crewmate on an older computer gets no video tool.
An older window, which lacks the two settings requests, shows no Video generation list.
