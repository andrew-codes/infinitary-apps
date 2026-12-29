# The phone's generated files

Git holds none of the files the phone generators write under `ios/` and `android/`:
the string files and typed messages,
the contract,
theme and scene files,
the card and panel hosts with their fonts,
the Settings bundles and the package tests' fixtures (`PHONE_FILES` in `scripts/phone-files.ts`,
which `.gitignore` lists).
The Tailscale notice stays committed,
since writing it needs Go and the helper's modules,
and so does `scripts/phone-card-modules.generated.json`,
the record of the hosts' modules the phone chooser reads.

`node scripts/phone-files.ts` writes them all,
first removing the ones already there,
and `pnpm install` runs it last;
`INFINITARY_PHONE_FILES=skip` leaves them alone in an install that needs none or whose files arrive another way.
A generator that fails leaves none written: an install warns and goes on, since the desktop needs none of them, and the command itself fails, which is what a phone build runs.
`pnpm check` runs it with `--if-none`, so after an install a generator that refuses its sources fails the check, on a batch's version too.
After changing a source they are written from, run it again before building a phone app.
A catalog problem does not stop the write: `node scripts/generate-messages.ts --check` names it.

Every phone build writes them before it builds:
`phone.yml`'s `request` job on Linux,
which hands them to the phone Macs as the `phone-files` artifact,
the jobs that run Gradle through `.github/actions/phone-files`,
which installs without package install scripts and writes them,
and the iPhone release and the Android emulator journeys by running the command themselves after an install that skips it.
The phone and Android choosers compare two versions by what each version's own generators write (`phoneVersion` in `scripts/phone-files.ts`):
the checked-out version's in place,
an earlier one's in a scratch checkout of it,
and a version from before the files left git by the copies it holds.
One writing takes about a minute (56 seconds and 2.2 GB at its peak on an Apple silicon Mac),
so an install on a job that only builds,
packages or drives the desktop sets `INFINITARY_PHONE_FILES=skip`;
the jobs that run the checks or the unit tests keep it on.
