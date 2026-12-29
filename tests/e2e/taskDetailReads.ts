import type { TaskDetail } from "../../src/shared/tasks";

/**
 * A task's detail as the read's own clocks leave it: an open task's `time`
 * and `splitTime` end at the moment of each read (docs/task-record.md,
 * "Where a task's time went"), so a stretch reaching that end reads as
 * running, and each lane's total, which its stretches already give, is left
 * out. Two reads of an open task that nothing changed between compare equal
 * this way.
 */
export function withoutReadClock({ time, splitTime, ...rest }: TaskDetail) {
  return {
    ...rest,
    ...(time ? { time: withoutItsEnd(time) } : {}),
    ...(splitTime ? { splitTime: withoutItsEnd(splitTime) } : {}),
  };
}

function withoutItsEnd(time: NonNullable<TaskDetail["splitTime"]>) {
  const end = (to: number) => (time.open && to === time.to ? "running" : to);
  return {
    from: time.from,
    to: end(time.to),
    open: time.open,
    lanes: time.lanes.map(({ lane, spans }) => ({
      lane,
      spans: spans.map((span) => ({ from: span.from, to: end(span.to) })),
    })),
  };
}
