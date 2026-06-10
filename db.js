// ================================================================
// db.js — Koneksi PostgreSQL (Supabase) untuk backend Nusantara Pay
//
// Memakai library 'pg'. Menyediakan helper yang MIRIP better-sqlite3
// (prepare().get/all/run + runTransaction) supaya server.js berubah minimal.
//
// Beda penting dari SQLite:
//  - Placeholder pakai $1,$2,... (helper ini otomatis ubah dari '?')
//  - Semua operasi ASYNC (pakai await)
//  - Ambil id baru pakai "RETURNING id"
// ================================================================
const { Pool } = require('pg');

// DATABASE_URL diisi di .env (lokal) atau environment Railway (produksi).
const connectionString = process.env.DATABASE_URL;

// SSL diperlukan untuk Supabase/cloud, tapi tidak untuk PostgreSQL lokal.
const isLocal = /localhost|127\.0\.0\.1/.test(connectionString || '');

const pool = new Pool({
  connectionString,
  ssl: isLocal ? false : { rejectUnauthorized: false },
});

// Ubah placeholder '?' jadi '$1, $2, ...' gaya PostgreSQL
function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

// Helper: meniru gaya db.prepare(sql).get/all/run dari better-sqlite3,
// tapi versi async untuk PostgreSQL.
function prepare(sql) {
  const text = toPg(sql);
  return {
    // Ambil 1 baris
    async get(...params) {
      const res = await pool.query(text, params);
      return res.rows[0];
    },
    // Ambil semua baris
    async all(...params) {
      const res = await pool.query(text, params);
      return res.rows;
    },
    // Jalankan (INSERT/UPDATE/DELETE). Kembalikan lastInsertRowid jika ada.
    async run(...params) {
      // Kalau INSERT tanpa RETURNING, tambahkan RETURNING id otomatis
      let q = text;
      const isInsert = /^\s*insert/i.test(q);
      if (isInsert && !/returning/i.test(q)) {
        q = q.replace(/;?\s*$/, ' RETURNING id');
      }
      const res = await pool.query(q, params);
      return {
        lastInsertRowid: res.rows[0]?.id,
        changes: res.rowCount,
      };
    },
  };
}

// Transaksi: BEGIN/COMMIT/ROLLBACK pakai 1 koneksi (client) yang sama.
async function runTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Sediakan 'prepare' versi client agar query di dalam transaksi
    // memakai koneksi yang sama.
    const txPrepare = (sql) => {
      const text = toPg(sql);
      return {
        async get(...p) { return (await client.query(text, p)).rows[0]; },
        async all(...p) { return (await client.query(text, p)).rows; },
        async run(...p) {
          let q = text;
          const isInsert = /^\s*insert/i.test(q);
          if (isInsert && !/returning/i.test(q)) {
            q = q.replace(/;?\s*$/, ' RETURNING id');
          }
          const res = await client.query(q, p);
          return { lastInsertRowid: res.rows[0]?.id, changes: res.rowCount };
        },
      };
    };
    const result = await fn(txPrepare);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

module.exports = {
  prepare,
  runTransaction,
  pool,
};
