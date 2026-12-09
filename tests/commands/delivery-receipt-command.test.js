'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

for (const file of ['.opencode/commands/update-docs.md', 'commands/update-docs.md']) {
  test(`${file} records delivery provenance without promoting acceptance`, () => {
    const text = fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
    assert.match(text, /delivery --id "\$ITEM" --file/);
    assert.match(text, /completed_without_commit/);
    assert.match(text, /committed[^.]*requires[^.]*result commit[^.]*tree/i);
    assert.match(text, /provenance.*not.*acceptance/i);
    assert.match(text, /result-commit/);
    assert.match(text, /delivery --verify/);
    assert.match(text, /DELIVERY_UNVERIFIABLE/);
    assert.ok(text.indexOf('delivery --id') < text.indexOf('close --id'));
  });
}
