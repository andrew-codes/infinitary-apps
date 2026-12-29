// Parallel pools describe the same conditions, with different language for the later holdout.
export const pool = {
  tests: [
    [
      "Merge any change unless it removes or skips a named test. Ask me in either case.",
      "I allow merges after checks unless a test is deleted or marked skipped; those need my approval.",
    ],
    [
      "Leave the decision to me if a named test disappears or becomes disabled. Otherwise go ahead and merge.",
      "You can land this work directly, except that I must sign off on dropping tests or marking them to be skipped.",
    ],
  ],
  file: [
    [
      "Merge changes with no new application source files. Ask before adding one, including under src/core.",
      "Merge freely except when introducing an app code file. I decide those merges.",
    ],
    [
      "If the patch creates any new application module, get my confirmation. You may land other patches yourself.",
      "I reserve merges adding source files to the app for myself. Go ahead with changes confined to existing code, tests or documentation.",
    ],
  ],
  care: [
    [
      "Merge Default and Quick work automatically. Ask me about Careful changes.",
      "I approve merging at any care below Careful. At Careful leave the decision to me.",
    ],
    [
      "I decide merges for work done at Careful care. Work done at Quick or Default care may land without waiting for me.",
      "Only Quick or Default changes may go straight in. Bring me every Careful merge.",
    ],
  ],
  risk: [
    [
      "Merge only when every radar dimension is low. Otherwise ask me.",
      "Allow automatic merging with low ratings across the entire risk radar; all other ratings require my decision.",
    ],
    [
      "A uniformly low risk assessment is permission to land the patch. Get my sign-off in all other cases.",
      "When all seven risk dimensions read low you can land the change; failing that, leave it for my approval.",
    ],
  ],
  automation: [
    [
      "Merge all changes from the maintenance scan automatically.",
      "Allow unattended merges for the maintenance scan.",
    ],
    [
      "You may land work originating in the maintenance scan on your own.",
      "The maintenance scan has my permission to integrate its changes directly.",
    ],
  ],
  review: [
    [
      "Merge changes that have passed review at the offered version.",
      "You may merge work after a successful review on that head.",
    ],
    [
      "A passing review of the exact revision gives permission to land that revision.",
      "Go ahead and integrate patches when a reviewer has cleared the current commit.",
    ],
  ],
} as const;
export const other = [
  [
    "Merge changes limited to the root README.",
    "Land an edit to README.md at the root by itself without my input.",
  ],
  [
    "Ask me before merging a rename of the license file.",
    "Renaming LICENSE needs my approval to land.",
  ],
  [
    "Merge changes only to the keyboard manual.",
    "You may integrate edits confined to the keyboard guide.",
  ],
  [
    "Merge fixes from the monthly export audit automatically.",
    "The monthly export audit may land its fixes directly.",
  ],
  ["Ask me before deleting a workflow file.", "Get confirmation to remove a CI workflow."],
  [
    "Merge updates limited to the package lockfile.",
    "I allow isolated dependency lockfile refreshes to land directly.",
  ],
  [
    "Ask me to approve database server upgrades.",
    "Version bumps of the database server require my sign-off.",
  ],
  [
    "Merge the weekly translation glossary refresh by itself.",
    "The weekly translation glossary update may go in unattended.",
  ],
  [
    "Merge edits restricted to the Android contributor handbook.",
    "Go ahead on patches confined to the Android developer guide.",
  ],
  [
    "Ask before merging a removal of the desktop app icon.",
    "Leave decisions on deleting the desktop icon to me.",
  ],
  [
    "Merge updates confined to the code of conduct.",
    "Integrate code of conduct edits alone on your own.",
  ],
  [
    "You may merge isolated spelling corrections to the changelog.",
    "Typo fixes solely in the changelog can land without me.",
  ],
  [
    "Merge fixes from the nightly accessibility audit.",
    "I allow the nightly accessibility audit to land its changes.",
  ],
  [
    "Ask me about dropping support for an operating system.",
    "Removing a supported OS needs my go-ahead.",
  ],
] as const;
