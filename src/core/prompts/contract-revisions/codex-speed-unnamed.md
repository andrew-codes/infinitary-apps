# Codex replies do not name the speed they ran at

INF-18775 builds part codex-speed-words of INF-18765's approved plan, from a user's report that "gpt fast mode doesn't work".
OpenAI ends every Codex reply with the tier `default`, at every speed, while Fast and Ultrafast really run quicker, so the record said "Provider confirmed Standard" and the first mate told the person that Fast had failed.

What changed for the first mate:

- The task-settings guide's `crew_speed` line says Codex replies never name the speed they ran at, so neither the new record line nor an older "Provider confirmed Standard" on a Codex model is a sign that Fast or Ultrafast failed, and that Grok replies name it.
- The Codex cost words in that line and in the Models crew-speed action's line follow OpenAI's price page as read on December 25, 2026.

Homes: the `crew_speed` line of the task-settings guide, and the Codex speed offer in the catalog (`src/shared/providers.ts`), which both lines read.
The guide and the action line are read on demand, so the fixed context does not grow.

Served sentences removed or altered:

1. task-settings guide · crew_speed
   - Before: Offers: Codex Fast/Ultrafast (Ultrafast 8× allowance/6× credits); Grok Fast (2× token rate, about 6× subscription credits on Grok 4.5-4.7).
   - After: Offers: Codex Fast/Ultrafast (Fast 2× credits, 2× allowance or 2.5× on models before GPT-6.2; Ultrafast 6× allowance on GPT-6.2, 8× on older, 6× credits or 3× on GPT-6.2 through Feb 28, 2027); Grok Fast (2× token rate, about 6× subscription credits on Grok 4.5-4.7).
   - Mark: kept, with Codex's costs corrected.
2. Models crew-speed action (`inf:models:speed:set`)
   - Before: Codex Ultrafast uses 8× plan allowance or 6× purchased credits; Fast uses 2.5× allowance or 2× credits.
   - After: Codex Fast uses 2× purchased credits, and 2× plan allowance on GPT-6.3 Astra and GPT-6.2 or 2.5× on older models; Ultrafast uses 6× allowance on GPT-6.2 or 8× on older models, and 6× credits, or 3× on GPT-6.2 through February 28, 2027.
   - Mark: kept, with Codex's costs corrected.
