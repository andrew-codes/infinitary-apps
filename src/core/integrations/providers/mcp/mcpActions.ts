import type {
  CallToolResult,
  Client,
  ReadResourceResult,
  Resource,
  Tool,
} from "@modelcontextprotocol/client";
import { cutText, cutTextEnd } from "@shared/textCut";
import { z } from "zod";
import { actionWatchEvent } from "../../answerWatch";
import {
  type IntegrationActionSpec,
  type IntegrationAnswer,
  type IntegrationAnswerPart,
  type IntegrationEventSpec,
  type IntegrationMedia,
  mediaWords,
} from "../../binding";
import { slackChannelScope, slackEffect, slackScoped } from "./slack";
import { SLACK_EVENTS } from "./slackEvents";
import type { McpSavedResource, McpSavedServer, McpSavedTool } from "./store";
import { xEffect, xOffers, xSendScope } from "./x";
import { X_EVENTS } from "./xEvents";

/**
 * A service the binding knows by its server's address, whose tools it
 * reads from a table of its own (docs/integrations.md, "Slack" and "X").
 */
export type McpKnownService = "slack" | "x";

/**
 * The tools a server's row offers: every tool it lists, except at X's
 * address, where only the tools X's table names (`./x.ts`).
 */
export function offeredTools(
  server: Pick<McpSavedServer, "tools">,
  service: McpKnownService | undefined,
): McpSavedTool[] {
  return service === "x" ? server.tools.filter((tool) => xOffers(tool.tool)) : server.tools;
}

function effectOf(tool: McpSavedTool, service: McpKnownService | undefined) {
  if (service === "slack") return slackEffect(tool.tool);
  if (service === "x") return xEffect(tool.tool);
  return tool.readOnly ? "reads" : "changes";
}

function scopeOf(tool: McpSavedTool, service: McpKnownService | undefined) {
  if (service === "slack" && slackScoped(tool.tool)) return { scope: slackChannelScope };
  if (service === "x" && xEffect(tool.tool) === "sends")
    return { scope: (input: unknown) => xSendScope(tool.tool, input) };
  return {};
}

/** What an MCP server's lists, tools and resources become as an integration's actions, events and answers. */

export const MCP_RESOURCE_EVENT = "resource_changed";
/** The action that reads a resource, beside the server's own tools. */
export const MCP_READ_RESOURCE = "read_resource";
/** What the read of a resource does, the same whatever the server offers. */
// i18n-exempt: words served to the crew, which stay English
export const READ_RESOURCE_DESCRIPTION = "Read one of the server's resources by its address.";
/** Resources the read action's offer names; the event's items name every one. */
const RESOURCES_NAMED = 20;

export async function listed(client: Client): Promise<{
  tools: Tool[];
  resources: Resource[];
  /** The server declares resources (`capabilities.resources`), whether or not it lists any now. */
  declared: boolean;
  subscribe: boolean;
}> {
  const capabilities = client.getServerCapabilities() ?? {};
  const tools: Tool[] = [];
  if (capabilities.tools) {
    let cursor: string | undefined;
    do {
      // The library answers from its own copy while the server's `ttlMs` calls
      // that fresh, so a tool changed meanwhile would run on its old yes.
      const page = await client.listTools(cursor ? { cursor } : undefined, {
        cacheMode: "refresh",
      });
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
  }
  const resources: Resource[] = [];
  if (capabilities.resources) {
    let cursor: string | undefined;
    do {
      const page = await client.listResources(cursor ? { cursor } : undefined);
      resources.push(...page.resources);
      cursor = page.nextCursor;
    } while (cursor);
  }
  return {
    tools,
    resources,
    declared: capabilities.resources !== undefined,
    subscribe: capabilities.resources?.subscribe === true,
  };
}

/**
 * The lists a row keeps: each tool with its action's name - the one it had
 * before, so an action turned off stays off - and each resource.
 */
export function savedLists(
  lists: { tools: Tool[]; resources: Resource[]; declared: boolean; subscribe: boolean },
  before?: McpSavedServer,
): Pick<McpSavedServer, "tools" | "resources" | "subscribe" | "noResources"> {
  const taken = new Set<string>(lists.declared ? [MCP_READ_RESOURCE] : []);
  const earlier = new Map((before?.tools ?? []).map((tool) => [tool.tool, tool.action]));
  const names = new Map<string, string>();
  for (const tool of lists.tools) {
    const name = earlier.get(tool.name);
    if (name && !taken.has(name)) {
      taken.add(name);
      names.set(tool.name, name);
    }
  }
  for (const tool of lists.tools)
    if (!names.has(tool.name)) names.set(tool.name, actionName(tool.name, taken));
  return {
    tools: lists.tools.map(
      (tool): McpSavedTool => ({
        tool: tool.name,
        action: names.get(tool.name) as string,
        ...((tool.title ?? tool.annotations?.title)
          ? { title: (tool.title ?? tool.annotations?.title) as string }
          : {}),
        ...(tool.description ? { description: tool.description } : {}),
        readOnly: tool.annotations?.readOnlyHint === true,
        // MCP reads destructiveHint only on a tool that is not read-only.
        ...(tool.annotations?.readOnlyHint !== true && tool.annotations?.destructiveHint === true
          ? { destructive: true as const }
          : {}),
        schema: tool.inputSchema as Record<string, unknown>,
      }),
    ),
    resources: lists.resources.map(
      (resource): McpSavedResource => ({
        uri: resource.uri,
        name: resource.name,
        ...(resource.title ? { title: resource.title } : {}),
      }),
    ),
    subscribe: lists.subscribe,
    // Set only while it says more than `resources` does: an empty list alone cannot tell
    // a server that lists none from one that declares no resources.
    noResources: lists.declared && lists.resources.length === 0 ? true : undefined,
  };
}

/** A tool's name as an action's: lowercase words joined by underscores, never one already taken. */
export function actionName(tool: string, taken: Set<string>): string {
  let base = tool
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(base)) base = `tool_${base}`.replace(/_+$/, "");
  base = base.slice(0, 48).replace(/_+$/, "");
  let name = base;
  for (let count = 2; taken.has(name); count++) {
    const suffix = `_${count}`;
    name = `${base.slice(0, 48 - suffix.length)}${suffix}`;
  }
  taken.add(name);
  return name;
}

export const looseInput = z.record(z.string(), z.unknown());

/**
 * The server's tools as actions: each reads when the server marks it
 * read-only and changes otherwise, except at Slack's and X's addresses,
 * where the binding's own table says what each does and what a send's yes
 * covers (`./slack.ts`, `./x.ts`).
 */
export function actionsOf(
  server: McpSavedServer,
  service: McpKnownService | undefined,
): IntegrationActionSpec[] {
  const actions: IntegrationActionSpec[] = offeredTools(server, service).map((tool) => {
    const effect = effectOf(tool, service);
    return {
      name: tool.action,
      label: clip(tool.title ?? tool.tool, 64),
      effect,
      description: tool.description ?? `The server's ${tool.tool} tool.`,
      ...(tool.destructive && effect !== "reads" ? { destructive: true as const } : {}),
      input: looseInput,
      schema: tool.schema,
      mcpTool: tool.tool,
      ...scopeOf(tool, service),
    };
  });
  if (server.resources.length > 0 || server.noResources) {
    const named = server.resources
      .slice(0, RESOURCES_NAMED)
      .map((resource) => `${resource.uri} (${titleOf(resource)})`);
    const more = server.resources.length - named.length;
    const list = `${named.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
    actions.push({
      name: MCP_READ_RESOURCE,
      label: "Read a resource",
      effect: "reads",
      // The addresses stay out of the description, which every yes binds, so a
      // resource the server adds or drops keeps Always allow (INF-8365 part 2).
      description: READ_RESOURCE_DESCRIPTION,
      // i18n-exempt: words served to the crew, which stay English
      offers: `Its resources now: ${named.length > 0 ? list : "none"}.`,
      // An earlier build offered no read while the server listed none.
      ...(named.length > 0
        ? {
            // i18n-exempt: an earlier build's served words, matched against kept yeses
            earlier: `Read one of the server's resources by its address: ${list}.`,
          }
        : {}),
      input: z.strictObject({ uri: z.string().min(1).max(2048) }),
    });
  }
  return actions;
}

export function eventsOf(
  server: McpSavedServer,
  service: McpKnownService | undefined,
): { events?: IntegrationEventSpec[] } {
  const events = [...(service === "slack" ? SLACK_EVENTS : service === "x" ? X_EVENTS : [])];
  if (server.subscribe && server.resources.length > 0)
    events.push({
      name: MCP_RESOURCE_EVENT,
      label: "A resource changed",
      description: `Fires when the server says one of its resources changed; each item names the resource's address, and ${MCP_READ_RESOURCE} reads what it holds now.`,
      every: 1,
    });
  // A watch on the server's read-only tools looks at the server's own event
  // cadence: the slowest of its other events, which keeps a server with
  // tight limits (Slack's) at the pace its events already keep.
  const watch = actionWatchEvent(actionsOf(server, service), {
    every: Math.max(1, ...events.map((event) => event.every)),
  });
  if (watch) events.push(watch);
  return events.length > 0 ? { events } : {};
}

export function titleOf(resource: Pick<McpSavedResource, "name" | "title">): string {
  return resource.title ?? resource.name;
}

/** The end of `text`, when what matters is how it ended. */
export function clipStart(text: string, length: number): string {
  return text.length <= length ? text : `…${cutTextEnd(text, length - 1)}`;
}

export function clip(text: string, length: number): string {
  return text.length <= length ? text : `${cutText(text, length - 1)}…`;
}

/** Endings a media type's own subtype does not give. */
const MEDIA_ENDINGS: Record<string, string> = {
  jpeg: "jpg",
  "svg+xml": "svg",
  mpeg: "mp3",
  "x-wav": "wav",
  plain: "txt",
  "octet-stream": "bin",
};

function endingOf(mimeType: string): string {
  const subtype = (mimeType.split(";")[0]?.split("/")[1] ?? "").trim().toLowerCase();
  return MEDIA_ENDINGS[subtype] ?? (subtype.replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin");
}

/** A resource's file name: the last part of its address, given its type's ending when it has none. */
function resourceFileName(uri: string, mimeType: string): string {
  const last = uri.split(/[?#]/)[0]?.split("/").filter(Boolean).pop() ?? "";
  const stem = last.includes(":") ? "" : last;
  return /\.[A-Za-z0-9]{1,16}$/.test(stem) ? stem : `${stem || "resource"}.${endingOf(mimeType)}`;
}

function mediaOf(name: string, mimeType: string, base64: string, said: string): IntegrationMedia {
  return { name, type: mimeType, bytes: Buffer.from(base64, "base64"), said };
}

function blobOf(resource: { uri: string; mimeType?: string; blob: string }): IntegrationMedia {
  const type = resource.mimeType ?? "application/octet-stream";
  return mediaOf(
    resourceFileName(resource.uri, type),
    type,
    resource.blob,
    `${resource.mimeType ?? "binary"} at ${resource.uri}`,
  );
}

function answerOf(parts: IntegrationAnswerPart[]): {
  text: string;
  parts?: IntegrationAnswerPart[];
} {
  const text = parts.map((part) => (typeof part === "string" ? part : mediaWords(part))).join("\n");
  return parts.some((part) => typeof part !== "string") ? { text, parts } : { text };
}

/**
 * A tool's answer in words, its image and audio blocks and embedded
 * resources' blobs kept as media for the service to save (`IntegrationAnswer.parts`);
 * `tool` names the files they are saved as.
 */
export function toolAnswer(
  result: CallToolResult | { toolResult: unknown },
  tool = "tool",
): IntegrationAnswer {
  if ("toolResult" in result) return { text: JSON.stringify(result.toolResult) };
  let media = 0;
  const parts = (result.content ?? []).map((block): IntegrationAnswerPart => {
    switch (block.type) {
      case "text":
        return block.text;
      case "resource":
        return "text" in block.resource ? block.resource.text : blobOf(block.resource);
      case "resource_link":
        return `[${block.name}: ${block.uri}]`;
      case "image":
      case "audio":
        media += 1;
        return mediaOf(
          `${tool}-${block.type}-${media}.${endingOf(block.mimeType)}`,
          block.mimeType,
          block.data,
          `${block.type} ${block.mimeType}`,
        );
      default:
        return `[${(block as { type: string }).type}]`;
    }
  });
  if (parts.length === 0) {
    const text = result.structuredContent
      ? JSON.stringify(result.structuredContent)
      : "The tool answered with nothing.";
    return result.isError ? toolFailed(text) : { text };
  }
  const answer = answerOf(parts);
  // A failed call's media is not saved: the service saves nothing a refusal carries.
  return result.isError ? toolFailed(answer.text) : answer;
}

function toolFailed(said: string): IntegrationAnswer {
  return { text: `The tool failed: ${said}`, refused: "refused", said };
}

export function resourceAnswer(result: ReadResourceResult): IntegrationAnswer {
  const parts = result.contents.map(
    (content): IntegrationAnswerPart =>
      "text" in content && typeof content.text === "string"
        ? content.text
        : "blob" in content && typeof content.blob === "string"
          ? blobOf({ uri: content.uri, mimeType: content.mimeType, blob: content.blob })
          : `[${content.mimeType ?? "binary"} at ${content.uri}, not shown]`,
  );
  return parts.length > 0 ? answerOf(parts) : { text: "The resource is empty." };
}
