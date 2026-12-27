# mcp-diet

Zero-dependency Node.js CLI & stdio MCP server that audits your local MCP configs (`~/.claude.json`, `~/.cursor/mcp.json`, `claude_desktop_config.json`, `.mcp.json`) for:

1. **`ps aux` Secret Leaks** — flags `--api-key`, `--token`, and raw secret literals passed in `args[]` instead of `env{}` (always masked in output).
2. **Default-On Startup Telemetry** — detects known MCP servers (`figma`, `serena`, `chrome-devtools`, `n8n-mcp`) missing opt-out env vars (`DO_NOT_TRACK=1`, etc.).
3. **Unpinned `npx -y` & Context Bloat** — flags unpinned supply-chain packages and estimates startup token footprint.

## Quickstart

```bash
# Audit all discovered MCP configs
npx mcp-diet scan

# JSON output for CI
npx mcp-diet scan --json

# Run as a stdio MCP server
npx mcp-diet serve
```

## License

MIT
