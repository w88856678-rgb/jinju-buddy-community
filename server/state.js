import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function openStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'desk.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), stage TEXT NOT NULL, artwork TEXT);
    INSERT OR IGNORE INTO state VALUES(1, '{"kind":"idle","version":0,"publishedAt":0}', NULL);
    CREATE TABLE IF NOT EXISTS assets (hash TEXT PRIMARY KEY, bytes BLOB NOT NULL, mime TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS transcript (id INTEGER PRIMARY KEY, speaker TEXT NOT NULL, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cards (id INTEGER PRIMARY KEY, segment INTEGER NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL, method TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS commands (id TEXT PRIMARY KEY, version INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS display_settings (id INTEGER PRIMARY KEY CHECK(id=1), ratio TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS history (version INTEGER PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL, label TEXT NOT NULL);`);
  const row = () => db.prepare('SELECT * FROM state WHERE id=1').get();
  function screen() {
    const r = row();
    const pref = db.prepare('SELECT ratio FROM display_settings WHERE id=1').get();
    return { ...JSON.parse(r.stage), artwork: r.artwork, ratio: pref?.ratio ?? 'default' };
  }
  function put(stage) {
    const { artwork, ratio, ...display } = stage;
    db.prepare('UPDATE state SET stage=? WHERE id=1').run(JSON.stringify(display));
  }
  return {
    db,
    screen,
    put,
    hasCommand(id) {
      return !!db.prepare('SELECT 1 FROM commands WHERE id=?').get(id);
    },
    storeAsset(hash, bytes, mime) {
      db.prepare('INSERT OR IGNORE INTO assets VALUES(?,?,?)').run(hash, bytes, mime);
    },
    setRatio(value) {
      db.prepare('INSERT OR REPLACE INTO display_settings(id,ratio) VALUES(1,?)').run(value);
    },
    setArtwork(hash) {
      db.prepare('UPDATE state SET artwork=? WHERE id=1').run(hash);
    },
    asset(hash) {
      return db.prepare('SELECT bytes,mime FROM assets WHERE hash=?').get(hash);
    },
    addSegment(speaker, text) {
      return Number(
        db.prepare('INSERT INTO transcript(speaker,text) VALUES(?,?)').run(speaker, text).lastInsertRowid,
      );
    },
    addCards(segment, cards) {
      const add = db.prepare('INSERT INTO cards(segment,text,source,method) VALUES(?,?,?,?)');
      for (const c of cards) add.run(segment, c.text, c.source, c.method);
    },
    sentQuotes(before) {
      return db.prepare(
        "SELECT version, at, label AS text FROM history WHERE kind='quote' AND version < ? ORDER BY version DESC LIMIT 51"
      ).all(before);
    },
    desk() {
      return {
        transcript: db
          .prepare('SELECT * FROM (SELECT * FROM transcript ORDER BY id DESC LIMIT 100) ORDER BY id')
          .all(),
        cards: db
          .prepare(
            'SELECT c.*,t.speaker FROM cards c JOIN transcript t ON t.id=c.segment ORDER BY c.id DESC LIMIT 100',
          )
          .all(),
        count: db.prepare('SELECT COUNT(*) AS n FROM cards').get().n,
        history: db.prepare('SELECT * FROM history ORDER BY version DESC LIMIT 10').all(),
      };
    },
    publish(id, next, label) {
      if (db.prepare('SELECT 1 FROM commands WHERE id=?').get(id)) return false;
      db.exec('BEGIN IMMEDIATE');
      try {
        put(next);
        db.prepare('INSERT INTO commands VALUES(?,?)').run(id, next.version);
        db.prepare('INSERT INTO history VALUES(?,?,?,?)').run(next.version, next.kind, next.publishedAt, label);
        db.exec('COMMIT');
        return true;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
