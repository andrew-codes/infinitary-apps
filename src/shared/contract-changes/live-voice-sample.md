A new request, `inf:live-voice:sample`, asks for one live voice reading the app's own line at the voice and pace saved for it, and answers the whole sample as at most six seconds of 24 kHz audio, that its provider's approval screen comes first, that another sample is being read, or why the voice could not read it.
The live voice settings answer's `style.pick` gains an optional `sample`, true where the home answers that request.
An older view reads the settings answer strictly, so the home leaves `sample` out for a view whose hello lacks this change, and that view shows no Hear it.
An older home sends no `sample` and has no such request, so a view then shows no Hear it.
