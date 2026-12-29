# A failed turn's refused reply

A `turn_failed` event may carry `replyRefused`: the name of the text or tool rule by which the app itself refused a custom connection's reply, and `conversation` when the conversation already held breaks it.
It holds nothing from the reply.
The host records it beside the failure on the task's timeline, says the rule on the failure's lines, and stops the retry by it ("Stuck at its provider").
`rule` is open text, so a newer side can name a rule an older one lacks; the older one then says the failure in its general line.
An older side ignores `replyRefused`, says the failure in its general line, as before, and keeps retrying.
