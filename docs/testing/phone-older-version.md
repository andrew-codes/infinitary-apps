# A phone request for an older version

Repo rule: this is how this repository's requested phone checks end, and no app behavior reads it.

A newer request of the same selection replaces the older one (`docs/testing.md`,
"What a task branch requests").
A branch rebuilt on a newer batch version names that version as its `base`,
which makes its request another selection,
so `phone.yml` also compares two requests that differ only in `base` or `last_pass`.
Its `replace-older-version` job (`scripts/phone-older-version.ts`) waits for the `request` job's choice,
then cancels each live request for an older version of the branch, waiting or running,
once a newer one was dealt every pass and package test the older one was dealt.
It reads them from the jobs each run's `phone-placement` artifact keeps (`jobs`),
and the run's summary names each request it cancelled and the one that covers it.

The older request stays when:

- the newer one runs fewer parts, as when its base or a later pass leaves some of them out;
- a newer request that stays counts on its version as the last pass;
- any other input differs, `task`, `reason` and `priority` apart, such as `parts` or `device`;
- both check one version;
- either is a rerun, is on `main` or belongs to a release's call;
- either one's choice is not saved, as on a branch whose `phone.yml` lacks the job;
- it was dealt no job, so it takes no phone Mac;
- it asks for wait clocks, tools or a scene export, which no chooser deals.

`android.yml` and `journeys.yml` still keep an older request whose `base` differs.

`tests/phone-older-version.test.ts` holds the rule over recorded requests and every order of three small ones.
