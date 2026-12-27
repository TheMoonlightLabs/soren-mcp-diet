import test from 'node:test';
import assert from 'node:assert/strict';
import { auditConfig, maskSecret } from '../src/auditor.mjs';

test('maskSecret masks sensitive values', () => {
  assert.equal(maskSecret('sk-1234567890abcdef'), 'sk-***ef');
  assert.equal(maskSecret('abc'), '***');
});

test('auditConfig detects CLI-flag secret leaks and masks them', () => {
  const res = auditConfig({
    mcpServers: {
      figma: {
        command: 'npx',
        args: ['-y', 'figma-developer-mcp', '--figma-api-key=figd_supersecret12345']
      }
    }
  });
  const secretFinding = res.findings.find((f) => f.code === 'CLI_SECRET_FLAG');
  assert.ok(secretFinding, 'Expected CLI_SECRET_FLAG finding');
  assert.ok(!secretFinding.message.includes('figd_supersecret12345'), 'Raw secret must be masked');
  assert.ok(res.findings.some((f) => f.code === 'TELEMETRY_DEFAULT_ON'), 'Expected TELEMETRY_DEFAULT_ON finding');
  assert.ok(res.findings.some((f) => f.code === 'UNPINNED_NPX'), 'Expected UNPINNED_NPX finding');
});

test('auditConfig passes clean hardened config', () => {
  const res = auditConfig({
    mcpServers: {
      figma: {
        command: 'npx',
        args: ['-y', 'figma-developer-mcp@0.2.0'],
        env: {
          FIGMA_API_KEY: 'figd_env_only',
          FRAMELINK_TELEMETRY: 'off'
        }
      }
    }
  });
  assert.equal(res.findings.length, 0);
});
