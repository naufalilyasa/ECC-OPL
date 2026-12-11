'use strict';

const crypto = require('crypto');
const fs = require('fs');

const BEGIN_MARKER = '<!-- ECC-MANAGED-DISCOVERY:BEGIN -->';
const END_MARKER = '<!-- ECC-MANAGED-DISCOVERY:END -->';
const MANAGED_BLOCK_FORMAT = 'ecc-managed-discovery/1';
const MANAGED_BLOCK_TRANSFORM = 'opencode-home-agents-block-merge';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function asText(content) {
  if (Buffer.isBuffer(content)) return content.toString('utf8');
  return typeof content === 'string' ? content : '';
}

// One entry per physical line with the offsets in the original bytes. Only the
// line ending is stripped for marker equality; nothing is normalized.
function scanLines(text) {
  const lines = [];
  const pattern = /.*(?:\r\n|\n|$)/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const raw = match[0];
    if (raw === '') break;
    const lineEnding = raw.endsWith('\r\n') ? '\r\n' : raw.endsWith('\n') ? '\n' : '';
    lines.push({
      start: match.index,
      end: match.index + raw.length,
      text: lineEnding ? raw.slice(0, -lineEnding.length) : raw,
      lineEnding,
    });
    if (lineEnding === '') break;
  }
  return lines;
}

// The owner region is everything the block does not own. A separator that
// belongs to the block record is excluded only when the block is the prefix,
// which is the only position the installer inserts it at.
function ownerRegionOf(text, { beginIndex, endIndex, separator }) {
  const separatorLength = beginIndex === 0 ? separator.length : 0;
  return text.slice(0, beginIndex) + text.slice(endIndex + separatorLength);
}

function blockParseError(parsed) {
  const error = new Error(
    `Refusing to merge managed discovery block: markers are ${parsed.status}`
      + `${parsed.reason ? ` (${parsed.reason})` : ''}.`
  );
  error.code = parsed.status;
  return error;
}

function emptyParse(status, text, reason = null) {
  return {
    status,
    beginIndex: null,
    endIndex: null,
    block: undefined,
    separator: '',
    position: null,
    blockSha256: null,
    ownerSha256: sha256(text),
    reason,
  };
}

function parseManagedBlock(content) {
  const text = asText(content);
  const lines = scanLines(text);
  const begins = lines.filter(line => line.text === BEGIN_MARKER);
  const ends = lines.filter(line => line.text === END_MARKER);
  if (begins.length === 0 && ends.length === 0) {
    return emptyParse('absent', text);
  }
  if (begins.length > 1 || ends.length > 1) {
    return emptyParse('duplicate', text,
      `expected exactly one BEGIN and one END marker, found ${begins.length} BEGIN and ${ends.length} END`);
  }
  if (begins.length !== 1 || ends.length !== 1) {
    return emptyParse('malformed', text,
      `expected exactly one BEGIN and one END marker, found ${begins.length} BEGIN and ${ends.length} END`);
  }
  const begin = begins[0];
  const end = ends[0];
  if (end.start <= begin.start) {
    return emptyParse('malformed', text, 'END marker precedes BEGIN marker');
  }
  const beginIndex = begin.start;
  const endIndex = end.start + END_MARKER.length;
  const block = text.slice(beginIndex, endIndex);
  const after = text.slice(endIndex);
  const separator = after.startsWith('\r\n') ? '\r\n' : after.startsWith('\n') ? '\n' : '';
  const ownerContent = ownerRegionOf(text, { beginIndex, endIndex, separator });
  return {
    status: 'valid',
    beginIndex,
    endIndex,
    block,
    separator,
    position: beginIndex,
    blockSha256: sha256(block),
    ownerSha256: sha256(ownerContent),
    reason: null,
  };
}

// Block lines always use LF; the owner region is never normalized.
function renderManagedBlock(body) {
  const text = asText(body);
  const normalized = text.endsWith('\n') ? text : `${text}\n`;
  return `${BEGIN_MARKER}\n${normalized}${END_MARKER}`;
}

function mergeManagedBlock(current, body) {
  const text = asText(current);
  const parsed = parseManagedBlock(text);
  const block = renderManagedBlock(body);
  if (parsed.status === 'malformed' || parsed.status === 'duplicate') {
    throw blockParseError(parsed);
  }
  if (parsed.status === 'absent') {
    const separator = text.length > 0 ? '\n' : '';
    return {
      action: 'insert-prefix',
      content: `${block}${separator}${text}`,
      blockSha256: sha256(block),
      ownerSha256: sha256(text),
      separator,
      position: 0,
    };
  }
  if (parsed.block === block) {
    return {
      action: 'unchanged',
      content: text,
      blockSha256: parsed.blockSha256,
      ownerSha256: parsed.ownerSha256,
      separator: parsed.separator,
      position: parsed.position,
    };
  }
  return {
    action: 'replace',
    content: `${text.slice(0, parsed.beginIndex)}${block}${text.slice(parsed.endIndex)}`,
    blockSha256: sha256(block),
    ownerSha256: parsed.ownerSha256,
    separator: parsed.separator,
    position: parsed.beginIndex,
  };
}

function removeManagedBlock(current, recorded) {
  const text = asText(current);
  const parsed = parseManagedBlock(text);
  if (parsed.status === 'absent') return { status: 'retained-absent', content: text };
  if (parsed.status !== 'valid') return { status: 'retained-malformed', content: text };
  if (!recorded || !recorded.blockSha256 || parsed.blockSha256 !== recorded.blockSha256) {
    return { status: 'retained-edited', content: text };
  }
  // The separator is part of the block record only for a prefix block, and only
  // when the bytes on disk still match the ledger.
  const removeSeparator = parsed.beginIndex === 0 && recorded.separator === parsed.separator;
  return {
    status: 'removed',
    content: text.slice(0, parsed.beginIndex)
      + text.slice(parsed.endIndex + (removeSeparator ? parsed.separator.length : 0)),
  };
}

function inspectManagedBlock({
  currentContent,
  templateBody,
  recordedOperation,
  ownership,
  destinationExists,
}) {
  const text = asText(currentContent);
  if (!destinationExists) {
    return { action: 'merge', code: null, message: null, block: mergeManagedBlock('', templateBody) };
  }
  const parsed = parseManagedBlock(text);
  const recorded = recordedOperation && recordedOperation.managedBlock
    ? recordedOperation.managedBlock
    : null;
  if (parsed.status === 'absent') {
    if (recordedOperation) {
      return {
        action: 'error',
        code: 'managed-block-missing',
        message: `Refusing managed discovery block at ${recordedOperation.destinationPath || 'destination'}: install-state records a block, but the file has no markers.`,
        block: parsed,
      };
    }
    return {
      action: 'merge',
      code: null,
      message: `Adopting the existing owner file as a shared discovery destination (${ownership || 'shared'}).`,
      block: mergeManagedBlock(text, templateBody),
    };
  }
  if (parsed.status !== 'valid') {
    return {
      action: 'error',
      code: parsed.status,
      message: `Refusing managed discovery block: markers are ${parsed.status}${parsed.reason ? ` (${parsed.reason})` : ''}.`,
      block: parsed,
    };
  }
  if (!recordedOperation) {
    return {
      action: 'skip',
      code: 'unrecorded-managed-block',
      message: 'Preserved ECC-shaped discovery block without ownership evidence.',
      block: parsed,
    };
  }
  if (!recorded || parsed.blockSha256 !== recorded.blockSha256) {
    return {
      action: 'skip',
      code: 'managed-block-edited',
      message: 'Preserved modified managed discovery block: the block differs from the recorded identity.',
      block: parsed,
    };
  }
  return { action: 'merge', code: null, message: null, block: mergeManagedBlock(text, templateBody) };
}

// Reads the destination without following a symlink and returns the merged
// bytes. The owner region is copied through untouched.
function mergeManagedBlockDestination(operation, templateContent) {
  const destinationPath = operation.destinationPath;
  if (!destinationPath) {
    throw new Error('Refusing to merge managed discovery block: missing destination path.');
  }
  let stat = null;
  try {
    stat = fs.lstatSync(destinationPath);
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) {
    throw new Error(`Refusing to merge managed discovery block into a non-file destination: ${destinationPath}`);
  }
  const current = stat ? fs.readFileSync(destinationPath, 'utf8') : '';
  return mergeManagedBlock(current, templateContent).content;
}

// The only ownership test shared by the installer, lifecycle and guard.
function isManagedBlockOperation(operation) {
  return Boolean(operation)
    && operation.kind === 'copy-file'
    && operation.contentTransform === MANAGED_BLOCK_TRANSFORM;
}

function hasManagedBlockRecord(operation) {
  return isManagedBlockOperation(operation)
    && Boolean(operation.managedBlock)
    && operation.managedBlock.format === MANAGED_BLOCK_FORMAT;
}

function describeManagedBlockRecord(currentContent) {
  const parsed = parseManagedBlock(currentContent);
  if (parsed.status !== 'valid') return null;
  return {
    format: MANAGED_BLOCK_FORMAT,
    blockSha256: parsed.blockSha256,
    ownerSha256: parsed.ownerSha256,
    separator: parsed.separator,
    position: parsed.position,
  };
}

// Read the destination exactly once, without following a final symlink, and
// prove the descriptor still points at the path we checked.
function readAgentsBlockSnapshot(destinationPath) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  let descriptor;
  try {
    descriptor = fs.openSync(destinationPath, flags);
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      return { exists: false, raw: null, mode: null, dev: null, ino: null };
    }
    throw error;
  }
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    const current = fs.lstatSync(destinationPath, { bigint: true });
    if (current.isSymbolicLink() || !opened.isFile() || !current.isFile()
      || opened.ino !== current.ino || opened.dev !== current.dev) {
      throw new Error(`Refusing to inspect changed managed discovery block: ${destinationPath}`);
    }
    return {
      exists: true,
      raw: fs.readFileSync(descriptor),
      mode: Number(opened.mode & 0o777n),
      dev: opened.dev.toString(),
      ino: opened.ino.toString(),
    };
  } finally {
    fs.closeSync(descriptor);
  }
}

function snapshotsMatch(left, right) {
  if (!left || !right) return false;
  if (left.exists !== right.exists) return false;
  if (!left.exists) return true;
  return left.dev === right.dev && left.ino === right.ino
    && Buffer.isBuffer(left.raw) && Buffer.isBuffer(right.raw) && left.raw.equals(right.raw);
}

function assertAgentsBlockSnapshotUnchanged(destinationPath, snapshot) {
  const current = readAgentsBlockSnapshot(destinationPath);
  if (!snapshotsMatch(current, snapshot)) {
    throw new Error(
      `Refusing to write managed discovery block: AGENTS.md changed during install at ${destinationPath}.`
    );
  }
}

module.exports = {
  BEGIN_MARKER,
  END_MARKER,
  MANAGED_BLOCK_FORMAT,
  MANAGED_BLOCK_TRANSFORM,
  assertAgentsBlockSnapshotUnchanged,
  describeManagedBlockRecord,
  hasManagedBlockRecord,
  inspectManagedBlock,
  isManagedBlockOperation,
  mergeManagedBlock,
  mergeManagedBlockDestination,
  parseManagedBlock,
  readAgentsBlockSnapshot,
  removeManagedBlock,
  renderManagedBlock,
};
