The live voice settings answer says what Google's list for the kept Gemini key came to when Live voice offers none of its voices.
It gains an optional `geminiLeftOut`, sent when that list held live voices and Live voice leaves out every one: `names`, those voices by Google's own names, and `supported`, every Gemini voice the home supports for calls.
In `sources`, Google may be locked with one of four new reasons, sent when the list could not be read and none read earlier is held: `list-region` (Google does not offer Gemini on the network the first mate's computer uses), `list-limited` (the key's request limit is reached), `list-unreachable` (Google could not be reached or did not answer in time) and `list-failed` (any other failure).
The key stays kept (`geminiKey`) under all four; a read that fails while an earlier list is held changes nothing in the answer.
An older view reads the answer strictly, so for a view whose hello lacks this change the home leaves `geminiLeftOut` out and sends Google ready with no voice in place of the four reasons, and that view's Google row reads as it did before.
An older home sends neither, and a view's Google row then reads as it did before.
