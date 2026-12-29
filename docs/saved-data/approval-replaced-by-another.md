# An ended approval another approval replaced

A kept merge approval on a task's delivery record may carry `replaced`:
the app's own approvals of the task's other changes that new work ended,
one per change,
kept when this approval took their place (`carryReplaced`, `src/core/orchestrator/replacedApprovals.ts`).
Each keeps which card's story note waits for its change's merge, and approves nothing.
It is an optional key inside JSON the record already keeps, so it needs no migration and the format revision stays 1.
A record saved before the key existed has none, so a note whose approval was already replaced shows at its crewmate's next close-out.
An older build does not read the key and shows the note the same way.
