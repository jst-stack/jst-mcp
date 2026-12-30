# @jst-stack/mcp

MCP server and Pi extension for [JST](https://github.com/jst-stack) architecture workflows. It exposes five operations — start a task, scaffold a slice, fetch a recipe, fetch an architecture section, run a quality gate — by delegating to a project's own `npm run create:slice`, `npm run lint:*`, and `npm run check:*` scripts. It duplicates no JST generator, lint, or architecture policy.

## Requirements

- Node.js `>= 24.15`
- A JST project (scaffolded with [`create-jst`](https://github.com/jst-stack/create-jst)) that exposes a `create:slice` script.

## Install: generic MCP clients

```bash
npm install -g @jst-stack/mcp
```

Add a stdio server to your client config, for example:

```json
{
  "mcpServers": {
    "jst": {
      "command": "jst-mcp"
    }
  }
}
```

## One-command registration

```bash
jst-mcp init           # write the config
jst-mcp init --dry-run # preview the change without writing
```

From a JST project, create-jst can install the server globally and register it with Pi:

```bash
create-jst mcp setup
```

## Install: Pi

```bash
npm install --save-dev @jst-stack/mcp
pi -e ./node_modules/@jst-stack/mcp/dist/pi/extension.js
```

Or reference the package subpath `@jst-stack/mcp/pi` from your Pi extensions configuration.

## Exported API

| Export | Shape |
| --- | --- |
| `.` | `JstServices`, `createMcpServer`, `main`, the ports and adapters, and the error classes |
| `./pi` | the Pi extension |
| `./package.json` | the package manifest |

## Documentation

- [MCP tools reference](https://github.com/jst-stack/jst/blob/main/docs/reference/mcp-tools.md)
- [Agent setup](https://github.com/jst-stack/jst/blob/main/docs/ai/setup.md)
- [Agent workflow](https://github.com/jst-stack/jst/blob/main/docs/ai/agent-workflow.md)
- [Failure recovery](https://github.com/jst-stack/jst/blob/main/docs/ai/failure-recovery.md)
- [Skill contract](https://github.com/jst-stack/jst/blob/main/docs/ai/skill-contract.md)
