#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
import { discoverConfigPaths, auditConfig } from '../src/auditor.mjs';

const VERSION = '0.1.0';

function printHelp() {
  console.log(`mcp-diet v${VERSION} — Audit MCP configs for context bloat, ps-aux secret leaks & telemetry

Usage:
  mcp-diet scan [path] [--json]   Audit discovered MCP configs (or a specific file)
  mcp-diet serve                  Run as a stdio JSON-RPC 2.0 MCP server
  mcp-diet --help                 Show this help
`);
}

function runScan(args) {
  const jsonMode = args.includes('--json');
  const fileArg = args.find((a) => !a.startsWith('-'));
  const paths = fileArg ? [fileArg] : discoverConfigPaths();

  if (paths.length === 0) {
    const empty = { ok: true, configs: [], message: 'No MCP config files found.' };
    console.log(jsonMode ? JSON.stringify(empty, null, 2) : empty.message);
    return;
  }

  const results = [];
  for (const p of paths) {
    try {
      const raw = fs.readFileSync(p, 'utf8');
      const parsed = JSON.parse(raw);
      results.push(auditConfig(parsed, p));
    } catch (err) {
      results.push({
        sourcePath: p,
        serverCount: 0,
        estimatedStartupTokens: 0,
        findings: [{ severity: 'high', code: 'PARSE_ERROR', server: '*', message: err.message }]
      });
    }
  }

  if (jsonMode) {
    console.log(JSON.stringify({ ok: true, version: VERSION, results }, null, 2));
    return;
  }

  for (const res of results) {
    console.log(`\n=== ${res.sourcePath} (${res.serverCount} servers, ~${res.estimatedStartupTokens} startup tokens) ===`);
    if (res.findings.length === 0) {
      console.log('  [OK] No issues found.');
    } else {
      for (const f of res.findings) {
        console.log(`  [${f.severity.toUpperCase()}] ${f.code} (${f.server}): ${f.message}`);
      }
    }
  }
}

function runMcpServer() {
  const TOOLS = [
    {
      name: 'audit_mcp_config',
      description: 'Audit an MCP config JSON object for ps-aux secret leaks, default-on telemetry, and context bloat.',
      inputSchema: {
        type: 'object',
        properties: {
          config: { type: 'object', description: 'Parsed mcp.json / claude_desktop_config.json object' },
          sourcePath: { type: 'string', description: 'Optional label for the config path' }
        },
        required: ['config']
      }
    }
  ];

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }

    if (!req || typeof req !== 'object' || Array.isArray(req) || req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
      const errId = (req && typeof req === 'object' && !Array.isArray(req) && req.id !== undefined) ? req.id : null;
      send({ jsonrpc: '2.0', id: errId, error: { code: -32600, message: 'Invalid Request' } });
      return;
    }

    const { id, method, params } = req;
    const isNotification = id === undefined;

    if (method === 'initialize') {
      if (!isNotification) {
        send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'mcp-diet', version: VERSION }
          }
        });
      }
    } else if (method === 'notifications/initialized') {
      // no-op notification
    } else if (method === 'tools/list') {
      if (!isNotification) {
        send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      }
    } else if (method === 'tools/call') {
      if (isNotification) return;
      const toolName = params?.name;
      if (toolName === 'audit_mcp_config') {
        const cfg = params?.arguments?.config;
        if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
          send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: arguments.config must be an object' } });
          return;
        }
        const result = auditConfig(cfg, params?.arguments?.sourcePath || '<mcp-input>');
        send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
        });
      } else {
        send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${toolName}` } });
      }
    } else if (!isNotification) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  });
}

const [, , cmd, ...rest] = process.argv;
if (!cmd || cmd === '--help' || cmd === '-h') {
  printHelp();
} else if (cmd === 'scan') {
  runScan(rest);
} else if (cmd === 'serve') {
  runMcpServer();
} else {
  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}
