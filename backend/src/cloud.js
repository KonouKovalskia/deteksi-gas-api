import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import pg from 'pg';

// Penyimpanan persisten opsional lewat Postgres/Neon yang sudah tersedia.
// Baris 1 menyimpan riwayat insiden, baris 2 menyimpan data push terenkripsi.
export function createCloud(env = {}) {
  const url = String(env.DATABASE_URL_UNPOOLED || env.DATABASE_URL || '').trim();
  if (!url) return null;
  // Keep private push material separate from event history (row 1).
  // A stable server-only PUSH_STORAGE_SECRET can outlive device credential rotation.
  const storageSecret = env.PUSH_STORAGE_SECRET || env.KUNCI_ALAT;
  let storageKey;
  function pushKey() {
    if (!storageSecret) throw new Error('Penyimpanan push belum dikonfigurasi.');
    return storageKey ??= scryptSync(storageSecret, 'lpg-guard/web-push/v1', 32);
  }
  let available = false;
  let initPromise = null;
  const pool = new pg.Pool({
    connectionString: url,
    ssl: { rejectUnauthorized: false },
    max: 1,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 8000,
  });
  pool.on('error', (err) => {
    console.error('Koneksi database error:', err?.message || err);
  });

  async function init() {
    if (!initPromise) {
      initPromise = pool
        .query(
          'create table if not exists lpg_guard_state (id integer primary key, data jsonb not null, updated_at timestamptz not null default now())',
        )
        .then(() => {
          available = true;
          return true;
        })
        .catch((err) => {
          available = false;
          console.error('Inisialisasi database gagal:', err?.message || err);
          return false;
        });
    }
    return initPromise;
  }

  return {
    get name() {
      return 'postgres';
    },
    get available() {
      return available;
    },
    async load() {
      if (!(await init())) return null;
      try {
        const result = await pool.query('select data from lpg_guard_state where id = 1');
        return result.rows[0]?.data || null;
      } catch (err) {
        console.error('Memuat data database gagal:', err?.message || err);
        return null;
      }
    },
    async save(data) {
      if (!(await init())) return false;
      try {
        await pool.query(
          'insert into lpg_guard_state (id, data, updated_at) values (1, $1::jsonb, now()) on conflict (id) do update set data = excluded.data, updated_at = now()',
          [JSON.stringify(data)],
        );
        return true;
      } catch (err) {
        console.error('Menyimpan data database gagal:', err?.message || err);
        return false;
      }
    },
    // Separate from incident exports and device snapshots.
    async teamDigest(id) {
      if (!(await init())) throw new Error('Database akun tidak tersedia.');
      const result = await pool.query("select data->>'digest' as digest from lpg_guard_state where id = $1", [id]);
      return result.rows[0]?.digest ?? null;
    },
    async setTeamDigest(id, digest) {
      if (!(await init())) throw new Error('Database akun tidak tersedia.');
      await pool.query(
        'insert into lpg_guard_state (id,data) values ($1,$2::jsonb) on conflict (id) do update set data=excluded.data, updated_at=now()',
        [id, JSON.stringify({ digest })],
      );
    },
    async loadPush() {
      if (!(await init())) throw new Error('Database push tidak tersedia.');
      const result = await pool.query('select data from lpg_guard_state where id = 2');
      const row = result.rows[0]?.data;
      if (!row) return null;
      const decipher = createDecipheriv('aes-256-gcm', pushKey(), Buffer.from(row.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(row.tag, 'base64'));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(row.body, 'base64')), decipher.final()]).toString('utf8'));
    },
    async savePush(snapshot) {
      if (!(await init())) throw new Error('Database push tidak tersedia.');
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', pushKey(), iv);
      const body = Buffer.concat([cipher.update(JSON.stringify(snapshot), 'utf8'), cipher.final()]);
      const data = {iv:iv.toString('base64'), tag:cipher.getAuthTag().toString('base64'), body:body.toString('base64')};
      await pool.query(
        'insert into lpg_guard_state (id, data) values (2, $1::jsonb) on conflict (id) do update set data = excluded.data, updated_at = now()',
        [JSON.stringify(data)],
      );
    },
    async close() {
      await pool.end().catch(() => {});
    },
  };
}
