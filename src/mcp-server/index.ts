// src/mcp-server/index.ts
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { SocketClient } from './socket-client'
import { socketPath } from '../shared/agent-bridge'
import { buildTools, callTool } from './tools'

const RESOLVED_BY = process.env['LOCAL_REVIEW_IDENTITY'] ?? 'mcp'

// The socket location follows a fixed rule, so a server an agent started for
// itself reaches a running app without being configured with its address.
const socketClient = new SocketClient()
socketClient.connect(socketPath(), { keepAlive: process.env['LOCAL_REVIEW_DAEMON'] === '1' })

const server = new Server(
  { name: 'local-code-review', version: '1.0.0' },
  { capabilities: { tools: {}, prompts: {} } }
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: buildTools(),
}))

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const args = (request.params.arguments ?? {}) as Record<string, string>
  return callTool(request.params.name, args, socketClient, RESOLVED_BY)
})

server.setRequestHandler(ListPromptsRequestSchema, async () => ({
  prompts: [
    {
      name: 'fix-review',
      description: 'Workflow prompt for implementing fixes from a local code review',
    },
  ],
}))

server.setRequestHandler(GetPromptRequestSchema, async (request) => {
  if (request.params.name !== 'fix-review') {
    throw new Error(`Unknown prompt: ${request.params.name}`)
  }
  return {
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: `You are implementing fixes from a local code review.

Use get_open_issues() to find open issues in this repository. It returns work_tree, the checkout that has the branch under review. Work only in that directory. If it returns an error, do not change any code: report the error to the user, call complete_assignment() and stop.

For each open issue:
1. Read the context and understand what needs to change
2. Implement the fix in work_tree and commit it there
3. Call mark_resolved() with the commit_sha of the fix, or mark_wont_fix(), with a clear explanation of what you did or why you skipped it

Rules:
- Never mark an issue without a resolution_comment
- Work through all open issues before finishing
- If an earlier commit in this session already fixed an issue, call mark_resolved() with that commit_sha. If it needed no change since the review, call mark_wont_fix() and explain what you observed
- When all issues are addressed, call complete_assignment() to signal that your fix session is done`,
        },
      },
    ],
  }
})

// Connect the stdio transport so MCP clients (Claude Code, VS Code) can
// call tools. The daemon the app spawns reads an empty stdin, so its
// transport ends at once and the socket connection keeps it running.
try {
  const transport = new StdioServerTransport()
  server.connect(transport).catch(() => {})
} catch {
  // Running as daemon without a stdio client — socket-only mode.
}
