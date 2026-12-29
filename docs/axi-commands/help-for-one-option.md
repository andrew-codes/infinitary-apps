# Help for one option

A first mate's help call that names options,
such as `update --help --hold`,
`update --help hold` or `update hold --help`,
answers those options alone (`verbOptionHelp`,
`src/core/axi/appToolCommands.ts`).
The answer gives each one's type, its whole description and its own fields', and the forms its flag takes.
It names the verb's other options and says how to read the whole help.
A key inside a JSON flag answers with that flag whole, and a word that names no option is said back under `not_options`.
A call that names no option gets the verb's help, and so does one with a flag before `--help`, since its writer had begun a call.
Only the first mate's commands pass these words on (`src/core/axi/seatCommands.ts`); a crewmate's `<command> <verb> --help` answers the same page whatever else is on the line.
