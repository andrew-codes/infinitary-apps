# A replay call the provider ended early

A call in the call replay held when it started and spoke every request.
A call the provider ended early lists a problem naming the call,
why it ended and each request it never spoke,
so the voice does not pass (`cutShort`,
`scripts/live-voice/score.ts`,
`tests/live-voice-score.test.ts`).
The score keeps those requests in `unspoken`, by call and words, so two runs compare on the requests both asked rather than on a count that left some out.
