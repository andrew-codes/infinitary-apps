# The SSH device tests' budgets

`src/core/devices/remoteLoginRestart.test.ts`, `homeAt.test.ts` and `cardAdds.test.ts` are probes in the SSH group of `scripts/affected-probes.ts`, beside the other Remote Login tests.
Each starts a throwaway `sshd` on loopback (`tests/helpers/sshServer.ts`,
skipped without it),
ssh,
tar and openssl through the home in `tests/helpers/remoteLoginHome.ts`;
`cardAdds.test.ts` adds curl,
and `homeAt.test.ts`'s copy-sending cases also need systemd on Linux.
Their budget is 15 s, and 30 s for `cardAdds.test.ts`.
