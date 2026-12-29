# A computer coming back goes on one conversation at a time

When a computer that runs work is back in reach (`docs/helper.md`, "Back in reach"), the tasks caught up together go on one lane per turn of the main thread.
Conversations that open or reopen together are taken one per turn too (`onConversationTurn` in `src/core/session/conversationTurns.ts`).
So a computer with many running tasks coming back never holds the window for all of them.
That computer's events for a conversation it reopened wait until the reopen's answer is taken.
