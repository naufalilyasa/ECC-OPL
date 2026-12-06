'use strict';

/**
 * Comment-preserving JSONC model edit.
 *
 * A JSONC file is never reformatted: a small span-aware scanner locates the
 * exact value (or insertion point) for `agents.<role>.model`, splices only
 * that text, and verifies the result by parsing the comment-stripped document.
 * Every byte outside the spliced span is untouched by construction.
 */

const { stripJsonc } = require('../jsonc');

const AGENTS_KEYS = ['agents', 'agent'];

function scan(text) {
  let index = 0;
  const fail = (message) => { const error = new Error(`${message} at ${index}`); error.code = 'JSONC_INVALID'; throw error; };
  const skipTrivia = () => {
    for (;;) {
      while (index < text.length && /\s/.test(text[index])) index += 1;
      if (text.startsWith('//', index)) {
        while (index < text.length && text[index] !== '\n') index += 1;
        continue;
      }
      if (text.startsWith('/*', index)) {
        const close = text.indexOf('*/', index + 2);
        if (close === -1) fail('unterminated comment');
        index = close + 2;
        continue;
      }
      return;
    }
  };
  const parseString = () => {
    if (text[index] !== '"') fail('expected string');
    const start = index;
    index += 1;
    while (index < text.length) {
      if (text[index] === '\\') { index += 2; continue; }
      if (text[index] === '"') { index += 1; return { type: 'string', start, end: index, value: JSON.parse(text.slice(start, index)) }; }
      index += 1;
    }
    fail('unterminated string');
    return null;
  };
  const parseValue = () => {
    skipTrivia();
    const char = text[index];
    if (char === '{') {
      const start = index;
      index += 1;
      const members = [];
      for (;;) {
        skipTrivia();
        if (text[index] === '}') { index += 1; break; }
        const key = parseString();
        skipTrivia();
        if (text[index] !== ':') fail('expected colon');
        index += 1;
        const value = parseValue();
        members.push({ key: key.value, keyNode: key, value });
        skipTrivia();
        if (text[index] === ',') { index += 1; continue; }
        if (text[index] === '}') { index += 1; break; }
        fail('expected comma or close brace');
      }
      return { type: 'object', start, end: index, members };
    }
    if (char === '[') {
      const start = index;
      index += 1;
      const items = [];
      for (;;) {
        skipTrivia();
        if (text[index] === ']') { index += 1; break; }
        items.push(parseValue());
        skipTrivia();
        if (text[index] === ',') { index += 1; continue; }
        if (text[index] === ']') { index += 1; break; }
        fail('expected comma or close bracket');
      }
      return { type: 'array', start, end: index, items };
    }
    if (char === '"') return parseString();
    const start = index;
    while (index < text.length && !/[\s,}\]]/.test(text[index])) index += 1;
    if (index === start) fail('expected value');
    return { type: 'literal', start, end: index, value: text.slice(start, index) };
  };
  const root = parseValue();
  skipTrivia();
  if (index !== text.length) fail('trailing content');
  return root;
}

function member(objectNode, key) {
  if (!objectNode || objectNode.type !== 'object') return null;
  // JSON.parse keeps the last duplicate key, so the scanner must too; a
  // first-wins lookup would edit a member that the effective document ignores.
  for (let i = objectNode.members.length - 1; i >= 0; i -= 1) {
    if (objectNode.members[i].key === key) return objectNode.members[i];
  }
  return null;
}

function lineIndent(text, position) {
  const lineStart = text.lastIndexOf('\n', position - 1) + 1;
  const prefix = text.slice(lineStart, position);
  const match = /^[ \t]*/.exec(prefix);
  return match ? match[0] : '';
}

function detectIndentUnit(text) {
  const match = /\n([ \t]+)"/.exec(text);
  return match ? match[1] : '  ';
}

function memberIndentOf(text, objectNode, unit) {
  if (objectNode.members && objectNode.members.length > 0) {
    return lineIndent(text, objectNode.members[0].keyNode.start);
  }
  return `${lineIndent(text, objectNode.start)}${unit}`;
}

function insertMember(text, objectNode, key, valueLiteral) {
  const unit = detectIndentUnit(text);
  const memberIndent = memberIndentOf(text, objectNode, unit);
  const body = text.slice(objectNode.start + 1, objectNode.end - 1);
  if (body.trim() === '') {
    const closingIndent = lineIndent(text, objectNode.start);
    const insertion = `\n${memberIndent}${JSON.stringify(key)}: ${valueLiteral}\n${closingIndent}`;
    return text.slice(0, objectNode.start + 1) + insertion + text.slice(objectNode.end - 1);
  }
  // Insert before the closing brace, keeping existing trailing whitespace.
  let last = objectNode.end - 1;
  while (last > objectNode.start && /\s/.test(text[last - 1])) last -= 1;
  const needsComma = text.slice(objectNode.start + 1, last).trimEnd().slice(-1) !== ',';
  const insertion = `${needsComma ? ',' : ''}\n${memberIndent}${JSON.stringify(key)}: ${valueLiteral}`;
  return text.slice(0, last) + insertion + text.slice(last);
}

/**
 * Set agents.<role>.model (or agent.<role>.model) in JSONC text.
 *
 * @returns {{ok: boolean, code?: string, text: string, changed?: boolean}}
 */
function setModelInJsonc(text, role, model) {
  if (typeof text !== 'string' || typeof role !== 'string' || typeof model !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', text };
  }
  let root;
  try {
    root = scan(text);
  } catch {
    return { ok: false, code: 'JSONC_INVALID', text };
  }
  if (root.type !== 'object') return { ok: false, code: 'JSONC_INVALID', text };

  const mapKey = AGENTS_KEYS.find(key => member(root, key)) || 'agents';
  let map = member(root, mapKey);
  if (map && map.value.type !== 'object') return { ok: false, code: 'JSONC_INVALID', text };
  if (!map) {
    const edited = insertMember(text, root, mapKey, `{\n${detectIndentUnit(text)}${JSON.stringify(role)}: { "model": ${JSON.stringify(model)} }\n}`);
    return verified(text, edited) ? { ok: true, text: edited, changed: true } : { ok: false, code: 'EDIT_UNVERIFIED', text };
  }
  const roleEntry = member(map.value, role);
  if (roleEntry && roleEntry.value.type !== 'object') return { ok: false, code: 'JSONC_INVALID', text };
  let edited;
  if (!roleEntry) {
    edited = insertMember(text, map.value, role, `{ "model": ${JSON.stringify(model)} }`);
  } else {
    const modelMember = member(roleEntry.value, 'model');
    if (modelMember) {
      if (modelMember.value.type !== 'string') return { ok: false, code: 'MODEL_NOT_STRING', text };
      // "Nothing to change" still has to be a document JSON.parse accepts: the
      // scanner tolerates literals (01, foo) that the real parser rejects.
      if (modelMember.value.value === model) {
        return verified(text, text)
          ? { ok: true, text, changed: false }
          : { ok: false, code: 'JSONC_INVALID', text };
      }
      edited = text.slice(0, modelMember.value.start) + JSON.stringify(model) + text.slice(modelMember.value.end);
    } else {
      edited = insertMember(text, roleEntry.value, 'model', JSON.stringify(model));
    }
  }
  if (!verified(text, edited, { mapKey, role, model })) return { ok: false, code: 'EDIT_UNVERIFIED', text };
  return { ok: true, text: edited, changed: edited !== text };
}

function verified(before, after, expected = null) {
  let parsed;
  try {
    parsed = JSON.parse(stripJsonc(after));
  } catch {
    return false;
  }
  let beforeParsed;
  try {
    beforeParsed = JSON.parse(stripJsonc(before));
  } catch {
    return false;
  }
  if (!expected) return typeof parsed === 'object';
  // Reconstruct the intended result from the original document and compare:
  // the edit must change exactly the expected model reference.
  const intended = JSON.parse(JSON.stringify(beforeParsed));
  if (!intended[expected.mapKey] || typeof intended[expected.mapKey] !== 'object') {
    intended[expected.mapKey] = {};
  }
  if (!intended[expected.mapKey][expected.role] || typeof intended[expected.mapKey][expected.role] !== 'object') {
    intended[expected.mapKey][expected.role] = {};
  }
  intended[expected.mapKey][expected.role].model = expected.model;
  return JSON.stringify(intended) === JSON.stringify(parsed);
}

module.exports = { setModelInJsonc };
