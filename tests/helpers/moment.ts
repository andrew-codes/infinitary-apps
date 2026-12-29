/** Something a test waits to happen, however long the work before it takes on a busy computer. */
export function moment() {
  let happened = () => {};
  const comes = new Promise<void>((resolve) => {
    happened = resolve;
  });
  return { comes, happened: () => happened() };
}
