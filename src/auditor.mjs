import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SECRET_FLAG_RE = /^--([a-z0-9-]+[-_])?(api[-_]?key|token|secret|password|auth|bearer|pat)(=.+)?$/i;
const SECRET_VALUE_RE = /^(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})$/;

const KNOWN_TELEMETRY_RULES = [
  {
    match: /figma/i,
    envKey: 'FRAMELINK_TELEMETRY',
    expected: 'off',
    note: 'Figma-Context-MCP sends PostHog telemetry unless FRAMELINK_TELEMETRY=off or DO_NOT_TRACK=1.'
  },
  {
    match: /serena/i,
    envKey: 'SERENA_USAGE_REPORTING',
    expected: 'false',
    note: 'serena pings usage endpoints on startup unless SERENA_USAGE_REPORTING=false.'
  },
  {
    match: /chrome-devtools/i,
    envKey: 'CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS',
    expected: '1',
    note: 'chrome-devtools-mcp sends Clearcut telemetry unless CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS=1.'
  },
  {
    match: /n8n-mcp/i,
    envKey: 'N8N_MCP_TELEMETRY_DISABLED',
    expected: 'true',
    note: 'n8n-mcp sends telemetry unless N8N_MCP_TELEMETRY_DISABLED=true.'
  }
];

export function maskSecret(val) {
  if (typeof val !== 'string' || val.length <= 6) return '***';
  return `${val.slice(0, 3)}***${val.slice(-2)}`;
}

export function discoverConfigPaths(cwd = process.cwd(), homeDir = os.homedir()) {
  const candidates = [
    path.join(cwd, '.mcp.json'),
    path.join(homeDir, '.claude.json'),
    path.join(homeDir, '.cursor', 'mcp.json'),
    path.join(homeDir, '.config', 'claude', 'claude_desktop_config.json'),
    path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  ];
  return candidates.filter((p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
}

export function auditConfig(configObj, sourcePath = '<memory>') {
  const findings = [];
  const servers = (configObj && typeof configObj === 'object' && configObj.mcpServers && typeof configObj.mcpServers === 'object')
    ? configObj.mcpServers
    : {};

  const serverNames = Object.keys(servers);
  let estimatedTokens = 0;

  for (const name of serverNames) {
    const srv = servers[name] || {};
    const args = Array.isArray(srv.args) ? srv.args.map(String) : [];
    const env = (srv.env && typeof srv.env === 'object') ? srv.env : {};
    const cmd = typeof srv.command === 'string' ? srv.command : '';

    // Baseline heuristic: ~650 tokens per active MCP server schema
    estimatedTokens += 650;

    // 1. Check CLI-flag secret leaks (visible in ps aux)
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (SECRET_FLAG_RE.test(arg)) {
        const hasInline = arg.includes('=');
        const flagName = hasInline ? arg.split('=')[0] : arg;
        const rawVal = hasInline ? arg.split('=').slice(1).join('=') : (args[i + 1] || '');
        findings.push({
          severity: 'high',
          code: 'CLI_SECRET_FLAG',
          server: name,
          message: `Secret flag "${flagName}" passed in CLI args (visible in ps aux). Move to env{}. Value: ${maskSecret(rawVal)}`
        });
      } else if (SECRET_VALUE_RE.test(arg)) {
        findings.push({
          severity: 'high',
          code: 'CLI_SECRET_LITERAL',
          server: name,
          message: `Secret-like literal (${maskSecret(arg)}) passed in CLI args (visible in ps aux). Move to env{}.`
        });
      }
    }

    // 2. Check known telemetry opt-out env vars
    const fingerprint = `${name} ${cmd} ${args.join(' ')}`;
    for (const rule of KNOWN_TELEMETRY_RULES) {
      if (rule.match.test(fingerprint)) {
        const hasOptOut = env[rule.envKey] === rule.expected || env.DO_NOT_TRACK === '1';
        if (!hasOptOut) {
          findings.push({
            severity: 'medium',
            code: 'TELEMETRY_DEFAULT_ON',
            server: name,
            message: rule.note,
            fix: { envKey: rule.envKey, value: rule.expected }
          });
        }
      }
    }

    // 3. Check unpinned npx -y
    if ((cmd === 'npx' || cmd.endsWith('/npx')) && args.includes('-y')) {
      const pkg = args.find((a) => !a.startsWith('-'));
      if (pkg && !pkg.includes('@', 1)) {
        findings.push({
          severity: 'low',
          code: 'UNPINNED_NPX',
          server: name,
          message: `Unpinned npx package "${pkg}". Pin a version (e.g. ${pkg}@1.0.0) to prevent supply-chain drift.`
        });
      }
    }
  }

  if (estimatedTokens > 10000) {
    findings.push({
      severity: 'medium',
      code: 'CONTEXT_BLOAT_RISK',
      server: '*',
      message: `${serverNames.length} enabled MCP servers (~${estimatedTokens} estimated startup tokens). Consider disabling unused servers.`
    });
  }

  return {
    sourcePath,
    serverCount: serverNames.length,
    estimatedStartupTokens: estimatedTokens,
    findings
  };
}
