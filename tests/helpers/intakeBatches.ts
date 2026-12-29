/** `count` batches of `size` items each, every item its own number, as the intake's list makes them. */
export const batchesOf = (count: number, size: number) =>
  Array.from({ length: count }, (_, i) => Array.from({ length: size }, (_, j) => i * size + j + 1));
