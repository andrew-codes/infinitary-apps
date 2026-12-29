# The Linux Secrets guest's package downloads

This adds to `docs/testing.md`, "Linux Secrets after a restart".

Each guest that `scripts/linux-secrets/vm.sh` starts installs its packages from the distribution's own server.
That server can reset a connection partway through one package, and apt then ends the download with status 100.
So the guest refreshes its package lists and downloads the packages alone, up to three times, 15 seconds apart.
Each try refreshes the lists again, because on Debian a list that fails to download is only a warning, and the download then fails on the package it cannot find.

The install then runs once from what was downloaded and needs no network.
A package that does not unpack or configure fails the job at once, and a package the server does not have fails it after the third try.
