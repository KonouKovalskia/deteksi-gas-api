import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { Guard } from './guard.js';

const tables = ['accounts', 'samples', 'receipts', 'links', 'incidents', 'events', 'commands', 'subscriptions', 'queue'];

export async function connectNeon(url) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 15000 });
  pool.on('error', (e) => console.error('Koneksi Neon terputus:', e.code || e.name));
  await pool.query(
    'CREATE TABLE IF NOT EXISTS cadangan_guard (id int PRIMARY KEY, waktu timestamptz NOT NULL, isi bytea NOT NULL)',
  );
  return pool;
}
export async function restore(pool, file) {
  if (existsSync(file)) return false;
  const { rows } = await pool.query('SELECT isi FROM cadangan_guard WHERE id=1');
  if (!rows.length) return false;
  writeFileSync(file, gunzipSync(rows[0].isi));
  return true;
}
export function pack(g, file) {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  try {
    const copy = new Guard({ sim: g.sim, file: join(dir, 'copy.sqlite'), now: g.now });
    try {
      copy.run('ATTACH DATABASE ? AS asal', file);
      copy.tx(() => {
        for (const name of tables)
          copy.run(
            `INSERT INTO main.${name} SELECT * FROM asal.${name}` +
              (name === 'samples' ? ` WHERE at>=${g.now() - 900000}` : '') + ' ORDER BY rowid',
          );
      });
      copy.db.exec('DETACH DATABASE asal');
    } finally {
      copy.db.close();
    }
    return gzipSync(readFileSync(join(dir, 'copy.sqlite')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function autoBackup(g, pool, file, { every = 5000, idle = 300000 } = {}) {
  const mark = (sql) => Object.values(g.one(sql)).join();
  const important = () => mark(
    "SELECT (SELECT max(rowid) FROM events), (SELECT group_concat(id) FROM subscriptions), (SELECT count(*) FROM queue WHERE status<>'QUEUED')",
  );
  const sample = () => mark('SELECT max(rowid) FROM samples');
  let savedImportant = null, savedSample = null, savedAt = 0, running = null;
  async function save() {
    const a = important(), b = sample();
    if (a === savedImportant && (b === savedSample || Date.now() - savedAt < idle)) return;
    await pool.query(
      'INSERT INTO cadangan_guard VALUES (1, now(), $1) ON CONFLICT (id) DO UPDATE SET waktu=excluded.waktu, isi=excluded.isi',
      [pack(g, file)],
    );
    savedImportant = a;
    savedSample = b;
    savedAt = Date.now();
  }
  const run = () => (running ??= save()
    .catch((e) => console.error('Cadangan Neon gagal:', e.code || e.name))
    .finally(() => { running = null; }));
  const timer = setInterval(run, every);
  return async () => {
    clearInterval(timer);
    await running;
    savedAt = 0;
    await run();
  };
}
