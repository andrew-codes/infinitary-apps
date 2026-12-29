# What the Mac release signs

`tests/release-sign-files.test.ts` has a budget of 10 s: its fastest run on a Mac took 1.2 s.
It signs a seeded app bundle of 400 files with the release's hook, through electron-builder's own signer in a Node child.
A stand-in `codesign` starts for each file it signs, so no keychain is reached.
