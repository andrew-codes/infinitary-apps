import { isAppRead } from "./openReads";
import type { BoundTool } from "./tools";

/**
 * `tool`, answering only once what it saved is on the disk (`OnDisk`;
 * docs/architecture.md, "An answer waits for the disk"): its caller goes on as
 * if it is, and never makes it again. A declared read saves nothing and answers
 * at once, and so does a refusal.
 */
export function onceOnDisk<Tool extends BoundTool>(
  tool: Tool,
  onDisk: (() => Promise<void>) | undefined,
): Tool {
  if (!onDisk || isAppRead(tool.name)) return tool;
  return {
    ...tool,
    run: async (params: unknown, signal?: AbortSignal) => {
      const output = await tool.run(params, signal);
      await onDisk();
      return output;
    },
  };
}
