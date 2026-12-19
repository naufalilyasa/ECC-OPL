#!/usr/bin/env node
'use strict';
/**
 * Stdio wrapper for time-mcp.
 *
 * time-mcp prints a human banner ("Starting Time MCP server...") to stdout
 * before any JSON-RPC message. Strict MCP clients (AGY) read that as the
 * initialize response and close the connection with
 * `invalid character 'S' looking for beginning of value`.
 *
 * This wrapper forwards only JSON-RPC lines (stdout lines that start with "{"),
 * so the server speaks clean MCP on stdout. stderr is passed through untouched.
 */
const { spawn } = require('node:child_process');
const readline = require('node:readline');

const child = spawn('npx', ['-y', 'time-mcp@1.0.6'], {
  stdio: ['pipe', 'pipe', 'inherit'],
  shell: false,
});

readline.createInterface({ input: child.stdout }).on('line', line => {
  if (line.trimStart().startsWith('{')) process.stdout.write(line + '\n');
});

process.stdin.pipe(child.stdin);
process.stdin.on('end', () => child.stdin.end());
child.on('exit', code => process.exit(code === null ? 1 : code));
