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
    // A comment opener is trivia, never part of the literal: consuming it
    // swallowed the comment and made valid JSONC unparseable.
    while (index < text.length && !/[\s,}\]]/.test(text[index])
      && !text.startsWith('//', index) && !text.startsWith('/*', index)) index += 1;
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

function skipTriviaAt(text, from) {
  let index = from;
  for (;;) {
    while (index < text.length && /\s/.test(text[index])) index += 1;
    if (text.startsWith('//', index)) {
      while (index < text.length && text[index] !== '\n') index += 1;
      continue;
    }
    if (text.startsWith('/*', index)) {
      const close = text.indexOf('*/', index + 2);
      index = close === -1 ? text.length : close + 2;
      continue;
    }
    return index;
  }
}

function insertMember(text, objectNode, key, valueLiteral) {
  const unit = detectIndentUnit(text);
  const memberIndent = memberIndentOf(text, objectNode, unit);
  const members = objectNode.members || [];
  const last = members.length > 0 ? members[members.length - 1] : null;

  // The insertion point is structural: after the last member value, its comma
  // and all trailing trivia. Comments are owner bytes; the new member is never
  // written inside one.
  let cursor = last ? last.value.end : objectNode.start + 1;
  let commaAt = null;
  cursor = skipTriviaAt(text, cursor);
  if (text[cursor] === ',') {
    commaAt = cursor;
    cursor = skipTriviaAt(text, cursor + 1);
  }

  const lineStart = text.lastIndexOf('\n', cursor - 1) + 1;
  const linePrefix = text.slice(lineStart, cursor);
  const atLineStart = /^[ \t]*$/.test(linePrefix);
  const memberLine = `${memberIndent}${JSON.stringify(key)}: ${valueLiteral}`;

  let insertAt;
  let insertion;
  if (atLineStart) {
    // The closing brace already owns its line: reuse that indentation.
    insertAt = lineStart;
    insertion = `${memberLine}\n`;
  } else {
    insertAt = cursor;
    insertion = `\n${memberLine}\n${lineIndent(text, objectNode.start)}`;
  }

  if (last && commaAt === null) {
    // The comma must sit right after the value, before any trailing comment.
    return text.slice(0, last.value.end) + ',' + text.slice(last.value.end, insertAt)
      + insertion + text.slice(insertAt);
  }
  return text.slice(0, insertAt) + insertion + text.slice(insertAt);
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
    return verified(text, edited, { mapKey, role, model }) ? { ok: true, text: edited, changed: true } : { ok: false, code: 'EDIT_UNVERIFIED', text };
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

function setOwn(target, key, value) {
  // Plain assignment to "__proto__" invokes the prototype setter; a review of
  // an owner document must never mutate Object.prototype.
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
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
  const map = Object.hasOwn(intended, expected.mapKey)
    && intended[expected.mapKey] !== null && typeof intended[expected.mapKey] === 'object'
    ? intended[expected.mapKey] : null;
  const mapTarget = map || {};
  if (!map) setOwn(intended, expected.mapKey, mapTarget);
  const roleEntry = Object.hasOwn(mapTarget, expected.role)
    && mapTarget[expected.role] !== null && typeof mapTarget[expected.role] === 'object'
    ? mapTarget[expected.role] : null;
  const roleTarget = roleEntry || {};
  if (!roleEntry) setOwn(mapTarget, expected.role, roleTarget);
  setOwn(roleTarget, 'model', expected.model);
  return JSON.stringify(intended) === JSON.stringify(parsed);
}

module.exports = { setModelInJsonc };
