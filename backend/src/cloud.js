import pg from 'pg';

// Penyimpanan persisten opsional lewat Postgres/Neon yang sudah tersedia.
// Hanya insiden, kejadian, dan antrean pengakuan yang disimpan (bukan telemetri
// mentah) agar hemat kuota dan tahan terhadap restart/redeploy Render.
export function createCloud(env = {}) {
  const url = String(env.DATABASE_URL_UNPOOLED || env.DATABASE_URL || '').trim();
  if (!url) return null;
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
    async close() {
      await pool.end().catch(() => {});
    },
  };
}
