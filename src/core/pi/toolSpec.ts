import { type Tool, type ToolCall, validateToolArguments } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { coerceLikePi, type JsonSchema, validateToolArgs } from "../session/toolArgs";
import { type BoundTool, toolContent } from "../session/tools";

/**
 * The Pi half of the one tool spec (primitives P7): Pi's tool for a bound
 * tool. The spec itself - every entry, the bound-tool shape and the
 * Firstmate's tool set - is runtime-neutral and lives in
 * `src/core/session/tools.ts`; the Claude generator is `claudeToolOf`
 * (`src/core/claude/claudeTaskTools.ts`).
 */

/**
 * A tool's parameters without their `title` labels. A label names a field in a command's call
 * template, where the description is too long to show; a session given the schema reads the
 * description, so the label only spends its fixed context. A parameter named `title` is a key of
 * `properties` and stays. A schema with no label is returned as it is, and one that changes keeps
 * TypeBox's non-enumerable marks, which its validator reads.
 */
function untitled(schema: unknown, names = false): unknown {
  if (schema === null || typeof schema !== "object") return schema;
  const fields = Object.getOwnPropertyDescriptors(schema);
  let changed = false;
  for (const [key, field] of Object.entries(fields)) {
    if (!field.enumerable) continue;
    if (!names && key === "title" && typeof field.value === "string") {
      delete fields[key];
      changed = true;
      continue;
    }
    const value = untitled(field.value, !names && key === "properties");
    if (value !== field.value) {
      field.value = value;
      changed = true;
    }
  }
  if (!changed) return schema;
  const copy = Array.isArray(schema) ? [] : Object.create(Object.getPrototypeOf(schema));
  return Object.defineProperties(copy, fields);
}

export function piToolOf(tool: BoundTool): ToolDefinition {
  const piSchemaTool: Tool = {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  };
  // defineTool is the SDK's parameter-inference identity helper. This adapter
  // already has a concrete return type: declaring data must not boot the SDK.
  return {
    name: tool.name,
    label: tool.label,
    description: tool.description,
    parameters: untitled(tool.parameters) as ToolDefinition["parameters"],
    prepareArguments: (args) => {
      // Pi passes `{}` for unreadable or non-object JSON while keeping the
      // parse reason in `toolCall.argumentsError`, which this hook cannot see.
      // Return empty objects untouched so Pi's own check prints that message.
      if (
        args === null ||
        typeof args !== "object" ||
        Array.isArray(args) ||
        Object.keys(args).length === 0
      ) {
        return args;
      }
      // Let Pi's coercing validator decide pass or fail first so calls Pi
      // accepts after coercion (optional nulls, numeric strings, single items)
      // still run unchanged.
      try {
        return validateToolArguments(piSchemaTool, {
          type: "toolCall",
          id: "",
          name: tool.name,
          arguments: args as ToolCall["arguments"],
        });
      } catch (piError) {
        const coerced = coerceLikePi(tool.parameters as JsonSchema, args);
        const checked = validateToolArgs(tool, coerced);
        if (!checked.ok) throw new Error(checked.message);
        throw piError;
      }
    },
    execute: async (_toolCallId, params) => {
      const output = await tool.run(params);
      return { content: toolContent(output), details: output.details ?? {} };
    },
  };
}

export function piToolsOf(tools: readonly BoundTool[]): ToolDefinition[] {
  return tools.map(piToolOf);
}
