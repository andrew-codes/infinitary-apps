A task's detail may carry `splitTime` beside `time`: the same clock with the wait before a start told apart by why, in two more lanes, `waiting-on-work` and `waiting-for-start`, beside a narrower `waiting-in-line`.
`time` keeps its seven lanes and reads that whole wait as `waiting-in-line`, so an older view draws the clock it always drew.
A view whose home sends no `splitTime` draws `time`.
