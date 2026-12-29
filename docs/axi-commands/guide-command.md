# The guide command prints a crewmate's guide as written

`infinitary-task-axi guide <name>` reads one of the guides a crewmate's prompt names (`docs/orchestrator-contract.md`, "Guides a crewmate opens").
It has no call template in the prompt, since each moment there names its whole command line (`namedInPrompt`, `src/core/axi/appToolRegistry.ts`).
Its answer is prose with quoted markup, so the command prints it as written and adds no help line (`answersProse`).
A computer that runs work answers it from its own build and asks the home nothing.
