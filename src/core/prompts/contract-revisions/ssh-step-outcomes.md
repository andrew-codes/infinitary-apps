# A terminal step run from a paired window

The choice to run administrator commands from a controlling window keeps the password and command output out of the paired connection.
The `terminal-step` wake alone names an SSH run and its nonzero exit status, and says the output is not returned.
The local terminal wake still includes the end of the output or says the command printed nothing.
The fixed context does not grow.
