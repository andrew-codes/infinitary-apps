# Built-in Tailscale's helper started again

`src/core/tailscale/tailscaleRestart.test.ts` has a budget of 10 s, five times its slowest case on a Mac, 1.3 s, rounded up.
It runs stand-in helpers as real child processes: one is killed, and one crashes with more on its error output than a pipe holds.
Each is started again after the service's 1-second wait.
