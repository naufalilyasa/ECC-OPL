#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { buildCommandDiscovery } = require('../lib/resolve-ecc-root');

const root = path.resolve(__dirname, '../..');
const dirs = ['commands', '.opencode/commands'];
const files = dirs.flatMap(dir => fs.readdirSync(path.join(root, dir))
  .filter(name => name.endsWith('.md')).map(name => path.join(dir, name)));
files.push('skills/design-build/SKILL.md');

for (const file of files) {
  const fullPath = path.join(root, file);
  const source = fs.readFileSync(fullPath, 'utf8');
  const expected = source.replace(/^([ \t]*)# ecc-discovery: (\w+) ([\w./-]+)\n[^\n]+/gm,
    (marker, indent, variable, capability) => `${marker.split('\n')[0]}\n${indent}${buildCommandDiscovery(variable, capability)}`);
  if (source === expected) continue;
  if (process.argv.includes('--write')) fs.writeFileSync(fullPath, expected);
  else {
    console.error(`Stale ECC discovery snippet: ${file}`);
    process.exitCode = 1;
  }
}
