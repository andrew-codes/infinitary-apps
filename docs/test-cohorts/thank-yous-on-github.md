# The thank-yous for shipped outside work

`src/core/batches/combine.outsideIssue.test.ts` combines two changes and an outside pull request's ref once,
with real git against a bare host,
and reads the `Outside-issue` lines back from the result; its budget is 10 s.

`tests/intake-thank-yous.integration.test.ts` asks real git, in one small tagged repository for each of its 4 cases,
which release holds a commit; its budget is 10 s per case.
