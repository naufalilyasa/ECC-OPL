'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// `node:sqlite` exists from Node 22.5. The package supports Node >= 18, so the
// fixture reports support instead of throwing at require time; native-specific
// tests skip on older runtimes while the rest of the suite still runs.
let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  DatabaseSync = null;
}
const nativeSupported = typeof DatabaseSync === 'function';

// A minimal OpenCode v2 session store for tests. It lives outside the project
// root. By default it is selected through the real user-store location by
// pointing HOME at the fixture (matching production resolution); tests that
// call the library directly can pass `bindHome: false` and the returned
// `dbPath` explicitly. The real store is never touched.
function createNativeSession({ root, sessionId = 's1', directory = root, bindHome = true } = {}) {
  if (!nativeSupported) throw new Error('node:sqlite requires Node >= 22.5');
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-native-home-'));
  const dbDir = path.join(homeDir, '.local', 'share', 'opencode');
  fs.mkdirSync(dbDir, { recursive: true });
  const dbPath = path.join(dbDir, 'opencode.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY,
      directory TEXT NOT NULL,
      parent_id TEXT,
      fork_session_id TEXT
    );
    CREATE TABLE session_message (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      type TEXT NOT NULL,
      seq INTEGER NOT NULL,
      time_created INTEGER NOT NULL,
      data TEXT NOT NULL
    );
  `);
  db.prepare('INSERT INTO session_v2 (id, directory, parent_id, fork_session_id) VALUES (?, ?, NULL, NULL)').run(sessionId, directory);

  let seq = 0;
  // os.homedir() uses HOME on POSIX and USERPROFILE (or HOMEDRIVE+HOMEPATH) on
  // Windows. Bind both so the fixture store is found on every CI platform.
  const homeKeys = bindHome ? ['HOME', 'USERPROFILE'] : [];
  const previousHome = homeKeys.map(key => [key, process.env[key]]);
  if (bindHome) for (const key of homeKeys) process.env[key] = homeDir;

  function insert(type, text, { createdAt = Date.now(), id } = {}) {
    const messageId = id || `msg_${crypto.randomBytes(8).toString('hex')}`;
    db.prepare(
      'INSERT INTO session_message (id, session_id, type, seq, time_created, data) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(messageId, sessionId, type, seq, createdAt, JSON.stringify({ time: { created: createdAt }, text }));
    seq += 1;
    return { id: messageId, createdAt, text };
  }

  function insertRaw({ id, type = 'user', createdAt = Date.now(), data }) {
    const messageId = id || `msg_${crypto.randomBytes(8).toString('hex')}`;
    db.prepare(
      'INSERT INTO session_message (id, session_id, type, seq, time_created, data) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(messageId, sessionId, type, seq, createdAt, data);
    seq += 1;
    return { id: messageId, createdAt };
  }

  return {
    dbPath,
    sessionId,
    addSession(id, sessionDirectory = root, { parentId = null, forkSessionId = null } = {}) {
      db.prepare('INSERT INTO session_v2 (id, directory, parent_id, fork_session_id) VALUES (?, ?, ?, ?)')
        .run(id, sessionDirectory, parentId, forkSessionId);
      return id;
    },
    addUser: (text, options) => insert('user', text, options),
    addAssistant: (text, options) => insert('assistant', text, options),
    addSynthetic: (text, options) => insert('synthetic', text, options),
    insertRaw,
    close() {
      db.close();
      if (bindHome) {
        for (const [key, value] of previousHome) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
      fs.rmSync(homeDir, { recursive: true, force: true });
    },
  };
}

module.exports = { createNativeSession, nativeSupported };
