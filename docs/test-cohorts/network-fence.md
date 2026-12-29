# Tests of the network fence

`tests/helpers/networkFence.test.ts` starts a Node child with the network fence, reads git through its dead proxy, and opens a headless Chromium under the fence's host rules.
Its budget is the 5 s default, and 15 s on the Chromium case.
