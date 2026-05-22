import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { dynamicTool, jsonSchema } from "ai";

const MCP_URL = "https://mcp.archera.ai/mcp";

export type ConnectedMcp = {
  client: Client;
  tools: Record<string, ReturnType<typeof dynamicTool>>;
  close(): Promise<void>;
};

export async function connectMcp(accessToken: string): Promise<ConnectedMcp> {
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
  const client = new Client({ name: "archera-slack-bot", version: "0.1.0" }, { capabilities: {} });
  await client.connect(transport);

  const { tools: discovered } = await client.listTools();
  const tools: Record<string, ReturnType<typeof dynamicTool>> = {};
  for (const t of discovered) {
    const inputSchema = (t.inputSchema ?? { type: "object", properties: {} }) as Record<string, unknown>;
    tools[t.name] = dynamicTool({
      description: t.description ?? "",
      inputSchema: jsonSchema(inputSchema),
      execute: async (args) => {
        const result = await client.callTool({
          name: t.name,
          arguments: args as Record<string, unknown>,
        });
        return result;
      },
    });
  }

  return {
    client,
    tools,
    async close() {
      try {
        await client.close();
      } catch (err) {
        console.error("[mcp] close error", err);
      }
    },
  };
}
