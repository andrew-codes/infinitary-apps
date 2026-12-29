# A reviewer waiting for its builder gets a quiet look

#2533's ask, as its approved plan shaped it: a Claude reviewer that returned its verdict waits for its builder's answer, often past the hour its prompt cache lasts, and then paid for its whole conversation again.
The `quiet-look` wake now also goes to a reviewer whose newest verdict is findings or blocked, or whose code pass still waits for the live proof.
Its words keep the sentence and add three waits: "You still wait for {builder} to answer the findings of your review", "to clear what blocked your review" or "to run its live proof, since its code passed your review", each ending "and the app wakes you when it hands its work back."
The Firstmate is told nothing new: a look moves no reviewer to a newer version unless it opens a new conversation, settles no verdict and never wakes the Firstmate as an unstated review.
The prompt and the tools are unchanged, so the fixed context does not grow.

The ledger entry that comes with it:

#2533. A Claude reviewer waiting for its builder gets the quiet look too, and a look leaves its review as it was.
