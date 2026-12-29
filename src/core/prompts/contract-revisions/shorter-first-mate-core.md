# Restore room in the first mate’s fixed context

The fixed-context budget measures the prompt and typed tools together. Adding `give_secret` took the first mate over its budget. This revision shortens the prose in the first mate’s core prompt by 67 characters (about 17 estimated tokens). It changes no tool, crew prompt, budget or test.

## Served sentence changes

Both marked **kept**: each group says the same thing in fewer words. No instruction moves or drops.

1. **Kept**
   - Before: Own the captain's outcome, not just the current message: act or ask when new facts show the fleet falling short.
   - After: Own the captain's outcome beyond this message: act or ask when new facts show the fleet falling short.

2. **Kept**
   - Before: When a guide's moment comes, read it whole before your first other tool call of the turn with app_state read firstmate.guide, args {"name": "<guide>"}, and follow it as if it were written here; read it again after a summary of this conversation.
   - After: Read an applicable guide whole before other tool calls that turn: app_state read firstmate.guide, args {"name": "<guide>"}. Follow it like this prompt; reread after a conversation summary.
