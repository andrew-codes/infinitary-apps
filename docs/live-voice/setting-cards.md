# A setting's own card stays the person's click

A card whose press changes a setting (`primitives/app-actions.md`, "A card whose press changes the setting") is on the list `clickOnlyForVoice` keeps (`src/core/orchestrator/voiceClickOnly.ts`).
A spoken yes never presses its button, since the change outlasts the call.
