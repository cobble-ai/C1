import { McpServer } from "@modelcontextprotocol/server";
import type { BridgeResult } from "./protocol";
import { WHAT_YOU_CAN_DO } from "./protocol";
import type { EditorRelay } from "./relay";
import { bridgeTools } from "./tools";

export interface ToolCaller {
  call(tool: string, args: unknown): Promise<BridgeResult>;
}

function asContent(result: BridgeResult) {
  const content: Array<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
  > = [];
  if (result.text) content.push({ type: "text", text: result.text });
  for (const image of result.images ?? []) {
    if (image.data) content.push({ type: "image", data: image.data, mimeType: image.mimeType });
  }
  if (!content.length) {
    content.push({ type: "text", text: "Can't tell. The editor returned nothing to compare." });
  }
  return { content, isError: result.isError === true || result.text.startsWith("Can't tell.") };
}

/** A fresh MCP server. Tool calls are forwarded and not remembered. */
export function createBridgeServer(relay: ToolCaller): McpServer {
  const server = new McpServer({
    name: "cobble-agent-bridge",
    version: "0.1.0",
  });

  for (const tool of bridgeTools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: {
          readOnlyHint: tool.readOnly,
          destructiveHint: tool.destructive,
          idempotentHint: tool.readOnly,
          openWorldHint: false,
        },
      },
      async (args: unknown) => {
        if (tool.name === "what_can_you_do") {
          return asContent({ text: WHAT_YOU_CAN_DO });
        }
        try {
          return asContent(await relay.call(tool.name, args ?? {}));
        } catch (error) {
          const text = error instanceof Error ? error.message : "The editor did not answer.";
          return asContent({ isError: true, text });
        }
      },
    );
  }

  return server;
}

export type { EditorRelay };
