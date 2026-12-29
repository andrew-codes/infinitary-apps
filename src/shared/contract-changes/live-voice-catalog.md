The live voice settings answer gains an optional `sources`: every live voice source in a fixed order, ready with its voices or locked with a closed reason code and the voices it would offer, each voice naming what it can do on a call.
A locked source's reason says why a sign-in or key the person has does not count, such as a Grok API key, a Codex subscription or an Amazon Bedrock sign-in without an AWS profile.
An older view reads the answer strictly, so the home leaves `sources` out for a view whose hello lacks this change, and that view lists only the voices its sign-ins reach, as before.
An older home sends no `sources`, and a view then lists only `models`, with no locked provider.
