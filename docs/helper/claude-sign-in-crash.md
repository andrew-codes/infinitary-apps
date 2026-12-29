# A Claude sign-in whose client crashed

On a computer that runs work, a Claude sign-in whose client died in Node.js leaves an error stream that ends in Node's footer, such as "Node.js v24.14.1", after a stack trace.
Those last lines are no reason, so the sign-in ends saying Claude Code there stopped with an error before it could sign in.
It names the stack's own error line, such as "Error: Cannot find module ...", and says to reinstall or update Claude Code there (`accountsClaudeLoginCrashedThere`, #1701).
