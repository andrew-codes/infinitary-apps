/** What GitHub answers a read of one file of a project, or 404 where it holds none. */
export const fileAnswer = (text: string | undefined, path: string) =>
  text === undefined
    ? { status: 404, json: { message: "Not Found" } }
    : {
        status: 200,
        json: {
          type: "file",
          path,
          encoding: "base64",
          content: Buffer.from(text).toString("base64"),
        },
      };
