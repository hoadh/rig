---
name: mcp
description: "Manage MCP servers: discover, analyze and run tools, prompts and resources. Use for MCP integrations and multi-server tool selection."
argument-hint: "[task or server-name]"
metadata:
  author: rig
  version: "1.0.0"
---

# MCP Servers

Skill for managing and interacting with Model Context Protocol (MCP) servers.

## Overview

MCP is an open protocol enabling AI agents to connect to external tools and data sources. This skill provides scripts and utilities to discover, analyze, and execute MCP capabilities from configured servers without polluting the main context window.

**Key Benefits**:
- Progressive disclosure of MCP capabilities (load only what's needed)
- Intelligent tool/prompt/resource selection based on task requirements
- Multi-server management from single config file
- Context-efficient: subagents handle MCP discovery and execution
- Persistent tool catalog: automatically saves discovered tools to JSON for fast reference

## When to Use This Skill

Use this skill when:
1. **Discovering MCP Capabilities**: Need to list available tools/prompts/resources from configured servers
2. **Task-Based Tool Selection**: Analyzing which MCP tools are relevant for a specific task
3. **Executing MCP Tools**: Calling MCP tools programmatically with proper parameter handling
4. **MCP Integration**: Building or debugging MCP client implementations
5. **Context Management**: Avoiding context pollution by delegating MCP operations to subagents

## Core Capabilities

### 1. Configuration Management

MCP servers configured in `.agents/.mcp.json`.

**Gemini CLI Integration** (recommended): Copy config to `.gemini/settings.json` (re-copy after editing `.mcp.json`; `ln -sf` silently copies on Windows Git Bash):
```bash
mkdir -p .gemini && cp .agents/.mcp.json .gemini/settings.json
```

See [references/configuration.md](references/configuration.md) and [references/gemini-cli-integration.md](references/gemini-cli-integration.md).

**Response Format**: Append the JSON format suffix from [references/gemini-cli-integration.md](references/gemini-cli-integration.md#response-format-put-it-in-the-prompt) to every Gemini prompt. Replies then look like:
```json
{"server":"name","tool":"name","success":true,"result":<data>,"error":null}
```

Do not rely on `GEMINI.md` for this: a project may use it for other instructions, not a response format.

### 2. Capability Discovery

```bash
node <Rig root>/skills/mcp/scripts/dist/cli.js list-tools  # Saves to assets/tools.json
node <Rig root>/skills/mcp/scripts/dist/cli.js list-prompts
node <Rig root>/skills/mcp/scripts/dist/cli.js list-resources
```

Aggregates capabilities from multiple servers with server identification.

### 3. Intelligent Tool Analysis

LLM analyzes `assets/tools.json` directly - better than keyword matching algorithms.

### 4. Tool Execution

**Primary: Gemini CLI** (if available)
```bash
# IMPORTANT: Use stdin piping, NOT -p flag (deprecated, skips MCP init)
echo "Take a screenshot of https://example.com" | gemini -y -m <gemini.model>
```

**Secondary: Direct Scripts**
```bash
node <Rig root>/skills/mcp/scripts/dist/cli.js call-tool memory create_entities '{"entities":[...]}'
```

**Fallback: mcp-runner Subagent**

See [references/gemini-cli-integration.md](references/gemini-cli-integration.md) for complete examples.

## Implementation Patterns

### Pattern 1: Gemini CLI Auto-Execution (Primary)

Use Gemini CLI for automatic tool discovery and execution. The JSON format suffix in the prompt makes the reply parseable.

**Quick Example**:
```bash
# IMPORTANT: Use stdin piping, NOT -p flag (deprecated, skips MCP init)
# <suffix> = JSON format suffix from references/gemini-cli-integration.md
gemini -y -m <gemini.model> <<'PROMPT'
Take a screenshot of https://example.com. <suffix>
PROMPT
```

**Expected Output**:
```json
{"server":"puppeteer","tool":"screenshot","success":true,"result":"screenshot.png","error":null}
```

**Benefits**:
- Automatic tool discovery
- Structured JSON responses (parseable by Claude)
- Format set in the prompt, independent of `GEMINI.md`
- Faster than subagent orchestration
- No natural language ambiguity

See [references/gemini-cli-integration.md](references/gemini-cli-integration.md) for complete guide.

### Pattern 2: Subagent-Based Execution (Fallback)

Use `mcp-runner` agent when Gemini CLI unavailable. Subagent discovers tools, selects relevant ones, executes tasks, reports back.

**Benefit**: Main context stays clean, only relevant tool definitions loaded when needed.

### Pattern 3: LLM-Driven Tool Selection

LLM reads `assets/tools.json`, intelligently selects relevant tools using context understanding, synonyms, and intent recognition.

### Pattern 4: Multi-Server Orchestration

Coordinate tools across multiple servers. Each tool knows its source server for proper routing.

## Scripts Reference

### scripts/mcp-client.ts

Core MCP client manager class. Handles:
- Config loading from `.agents/.mcp.json`
- Connecting to multiple MCP servers
- Listing tools/prompts/resources across all servers
- Executing tools with proper error handling
- Connection lifecycle management

### scripts/cli.ts

Command-line interface for MCP operations. Commands:
- `list-tools` - Display all tools and save to `assets/tools.json`
- `list-prompts` - Display all prompts
- `list-resources` - Display all resources
- `call-tool <server> <tool> <json>` - Execute a tool

**Note**: `list-tools` persists complete tool catalog to `assets/tools.json` with full schemas for fast reference, offline browsing, and version control.

## Quick Start

**Method 1: Gemini CLI** (recommended)
```bash
npm install -g @google/gemini-cli
mkdir -p .gemini && cp .agents/.mcp.json .gemini/settings.json
# IMPORTANT: Use stdin piping, NOT -p flag (deprecated, skips MCP init)
# <suffix> = JSON format suffix from references/gemini-cli-integration.md
gemini -y -m <gemini.model> <<'PROMPT'
Take a screenshot of https://example.com. <suffix>
PROMPT
```

Returns structured JSON: `{"server":"puppeteer","tool":"screenshot","success":true,"result":"screenshot.png","error":null}`

**Method 2: Scripts**
```bash
node <Rig root>/skills/mcp/scripts/dist/cli.js list-tools  # Saves to assets/tools.json
node <Rig root>/skills/mcp/scripts/dist/cli.js call-tool memory create_entities '{"entities":[...]}'
```

**Method 3: mcp-runner Subagent**

See [references/gemini-cli-integration.md](references/gemini-cli-integration.md) for complete guide.

## Technical Details

See [references/mcp-protocol.md](references/mcp-protocol.md) for:
- JSON-RPC protocol details
- Message types and formats
- Error codes and handling
- Transport mechanisms (stdio, HTTP+SSE)
- Best practices

## Integration Strategy

### Execution Priority

1. **Gemini CLI** (Primary): Fast, automatic, intelligent tool selection
   - Check: `command -v gemini`
   - Execute: `echo "<task>" | gemini -y -m <gemini.model>`
   - **IMPORTANT**: Use stdin piping, NOT `-p` flag (deprecated, skips MCP init)
   - Best for: All tasks when available

2. **Direct CLI Scripts** (Secondary): Manual tool specification
   - Use when: Need specific tool/server control
   - Execute: `node <Rig root>/skills/mcp/scripts/dist/cli.js call-tool <server> <tool> <args>`

3. **mcp-runner Subagent** (Fallback): Context-efficient delegation
   - Use when: Gemini unavailable or failed
   - Keeps main context clean

### Integration with Agents

The `mcp-runner` agent uses this skill to:
- Check Gemini CLI availability first
- Execute via `gemini` command if available
- Fallback to direct script execution
- Discover MCP capabilities without loading into main context
- Report results back to main agent

This keeps main agent context clean and enables efficient MCP integration.
