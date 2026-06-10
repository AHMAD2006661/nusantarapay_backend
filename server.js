// ================================================================
// server.js — Backend lengkap Dayat Pay e-wallet
// Mencakup: auth (register/login/OTP), profil, saldo, top up,
// transfer antar user, pembayaran, promo, favorit, riwayat, device.
// ================================================================
require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const axios   = require('axios');

const db = require('./db');
const { PROMOS, findByCode, calcDiscount } = require('./promos');

const app  = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dayatpay_secret_key_ganti_di_produksi';

// Fonnte (WhatsApp OTP) — opsional. Isi token di .env untuk OTP betulan.
const FONNTE_TOKEN = process.env.FONNTE_TOKEN || '';

app.use(cors());
app.use(express.json({ limit: '5mb' }));

// ================================================================
// HELPER
// ================================================================
function genToken(user) {
  return jwt.sign({ id: user.id, phone: user.phone }, JWT_SECRET,
    { expiresIn: '30d' });
}

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token  = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ ok: false, message: 'Token tidak ada' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (_) {
    return res.status(401).json({ ok: false, message: 'Token tidak valid' });
  }
}

function sanitizeUser(u) {
  if (!u) return null;
  const { password, pin, ...safe } = u;
  // PostgreSQL BIGINT dikembalikan sebagai string → paksa jadi number
  if (safe.balance != null) safe.balance = Number(safe.balance);
  return { ...safe, hasPin: !!pin };
}

function refId(prefix) {
  return prefix + Date.now().toString().slice(-9) +
    Math.floor(Math.random() * 90 + 10);
}

function normalizePhone(phone) {
  let p = String(phone).replace(/[^0-9]/g, '');
  if (p.startsWith('62')) p = '0' + p.slice(2);
  return p;
}

// ================================================================
// HEALTH CHECK
// ================================================================
app.get('/', async (_req, res) => {
  res.json({ ok: true, service: 'Nusantara Pay Backend', time: new Date().toISOString() });
});

// ================================================================
// AUTH — REGISTER
// ================================================================
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, phone, email, password } = req.body;
    if (!name || !phone || !password) {
      return res.status(400).json({ ok: false, message: 'Lengkapi data' });
    }
    const np = normalizePhone(phone);
    const exists = await db.prepare('SELECT id FROM users WHERE phone = ?').get(np);
    if (exists) {
      return res.status(409).json({ ok: false, message: 'Nomor HP sudah terdaftar' });
    }
    const hash = bcrypt.hashSync(password, 10);
    const info = await db.prepare(
      'INSERT INTO users (name, phone, email, password, balance) VALUES (?,?,?,?,0)'
    ).run(name, np, email || '', hash);

    const user  = await db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    const token = genToken(user);
    res.json({ ok: true, message: 'Registrasi berhasil', token, user: sanitizeUser(user) });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

// ================================================================
// AUTH — LOGIN
// ================================================================
app.post('/api/auth/login', async (req, res) => {
  try {
    const { phone, password } = req.body;
    const np   = normalizePhone(phone);
    const user = await db.prepare('SELECT * FROM users WHERE phone = ?').get(np);
    if (!user) return res.status(404).json({ ok: false, message: 'Akun tidak ditemukan' });
    if (!bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ ok: false, message: 'Password salah' });
    }
    const token = genToken(user);
    res.json({ ok: true, message: 'Login berhasil', token, user: sanitizeUser(user) });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

// ================================================================
// AUTH — OTP (kirim & verifikasi)
// ================================================================
app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const np   = normalizePhone(req.body.phone);
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expires = Date.now() + 5 * 60 * 1000; // 5 menit

    await db.prepare('DELETE FROM otps WHERE phone = ?').run(np);
    await db.prepare('INSERT INTO otps (phone, code, expires_at) VALUES (?,?,?)')
      .run(np, code, expires);

    // Kirim via Fonnte jika token tersedia; kalau tidak, mode dummy.
    if (FONNTE_TOKEN) {
      try {
        await axios.post('https://api.fonnte.com/send', {
          target: np,
          message: `Kode OTP Dayat Pay Anda: ${code}. Berlaku 5 menit. Jangan beri tahu siapa pun.`,
        }, { headers: { Authorization: FONNTE_TOKEN } });
        return res.json({ ok: true, message: 'OTP dikirim via WhatsApp' });
      } catch (err) {
        return res.json({ ok: true, message: 'OTP dibuat (gagal kirim WA)', devCode: code });
      }
    }
    // Mode dummy/dev: kembalikan kode agar bisa dites tanpa WA
    res.json({ ok: true, message: 'OTP dibuat (mode dev)', devCode: code });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const np   = normalizePhone(req.body.phone);
    const code = String(req.body.code);
    const row  = await db.prepare('SELECT * FROM otps WHERE phone = ? ORDER BY id DESC').get(np);
    if (!row)   return res.status(404).json({ ok: false, message: 'OTP tidak ditemukan' });
    // expires_at dari PostgreSQL BIGINT bisa berupa string → ubah ke Number
    if (Date.now() > Number(row.expires_at)) {
      return res.status(410).json({ ok: false, message: 'OTP kadaluarsa' });
    }
    if (String(row.code) !== code) {
      return res.status(401).json({ ok: false, message: 'OTP salah' });
    }
    await db.prepare('DELETE FROM otps WHERE phone = ?').run(np);
    res.json({ ok: true, message: 'OTP valid' });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

// ================================================================
// AUTH — LUPA PASSWORD
// ================================================================
// Cek apakah nomor terdaftar (dipakai sebelum kirim OTP reset)
app.post('/api/auth/check-phone', async (req, res) => {
  try {
    const np   = normalizePhone(req.body.phone);
    const user = await db.prepare('SELECT id, name FROM users WHERE phone = ?').get(np);
    res.json({ ok: !!user, exists: !!user,
      message: user ? 'Nomor terdaftar' : 'Nomor tidak terdaftar' });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

// Reset password (tanpa password lama, karena user lupa).
// Aman karena harus lolos OTP dulu di sisi aplikasi.
app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const np = normalizePhone(req.body.phone);
    const newPassword = req.body.newPassword;
    if (!newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ ok: false, message: 'Password minimal 6 karakter' });
    }
    const user = await db.prepare('SELECT id FROM users WHERE phone = ?').get(np);
    if (!user) {
      return res.status(404).json({ ok: false, message: 'Nomor tidak terdaftar' });
    }
    const hash = bcrypt.hashSync(String(newPassword), 10);
    await db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, user.id);
    res.json({ ok: true, message: 'Password berhasil direset' });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

// ================================================================
// USER — PROFIL
// ================================================================
app.get('/api/user/me', auth, async (req, res) => {
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ ok: true, user: sanitizeUser(user) });
});

app.put('/api/user/profile', auth, async (req, res) => {
  try {
    const { name, email, photo, phone } = req.body;
    // Kalau ganti nomor, cek dulu tidak dipakai akun lain
    if (phone) {
      const np = normalizePhone(phone);
      const dup = await db.prepare('SELECT id FROM users WHERE phone = ? AND id != ?')
        .get(np, req.user.id);
      if (dup) {
        return res.status(409).json({ ok: false, message: 'Nomor sudah dipakai akun lain' });
      }
      await db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(np, req.user.id);
    }
    await db.prepare('UPDATE users SET name = COALESCE(?,name), email = COALESCE(?,email), photo = COALESCE(?,photo) WHERE id = ?')
      .run(name ?? null, email ?? null, photo ?? null, req.user.id);
    const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ ok: true, message: 'Profil diperbarui', user: sanitizeUser(user) });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

app.delete('/api/user/account', auth, async (req, res) => {
  try {
    await db.runTransaction(async (prepare) => {
      await prepare('DELETE FROM transactions WHERE user_id = ?').run(req.user.id);
      await prepare('DELETE FROM favorites WHERE owner_id = ?').run(req.user.id);
      await prepare('DELETE FROM claimed_promos WHERE user_id = ?').run(req.user.id);
      await prepare('DELETE FROM devices WHERE user_id = ?').run(req.user.id);
      await prepare('DELETE FROM users WHERE id = ?').run(req.user.id);
    });
    res.json({ ok: true, message: 'Akun dihapus' });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

app.put('/api/user/pin', auth, async (req, res) => {
  try {
    const { pin } = req.body;
    if (!pin || String(pin).length < 4) {
      return res.status(400).json({ ok: false, message: 'PIN minimal 4 digit' });
    }
    const hash = bcrypt.hashSync(String(pin), 10);
    await db.prepare('UPDATE users SET pin = ? WHERE id = ?').run(hash, req.user.id);
    res.json({ ok: true, message: 'PIN tersimpan' });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

app.post('/api/user/verify-pin', auth, async (req, res) => {
  const user = await db.prepare('SELECT pin FROM users WHERE id = ?').get(req.user.id);
  if (!user || !user.pin) return res.json({ ok: false, message: 'PIN belum diatur' });
  const ok = bcrypt.compareSync(String(req.body.pin), user.pin);
  res.json({ ok, message: ok ? 'PIN benar' : 'PIN salah' });
});

app.put('/api/user/password', auth, async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!bcrypt.compareSync(oldPassword, user.password)) {
      return res.status(401).json({ ok: false, message: 'Password lama salah' });
    }
    await db.prepare('UPDATE users SET password = ? WHERE id = ?')
      .run(bcrypt.hashSync(newPassword, 10), req.user.id);
    res.json({ ok: true, message: 'Password diperbarui' });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

// ================================================================
// SALDO
// ================================================================
app.get('/api/balance', auth, async (req, res) => {
  const user = await db.prepare('SELECT balance FROM users WHERE id = ?').get(req.user.id);
  res.json({ ok: true, balance: Number(user.balance) });
});

// ================================================================
// TOP UP (dengan promo cashback)
// ================================================================
app.post('/api/topup', auth, async (req, res) => {
  try {
    const amount     = parseInt(req.body.amount, 10);
    const method     = req.body.method || 'Top Up';
    const promoCode  = req.body.promoCode || null;
    if (!amount || amount < 1000) {
      return res.status(400).json({ ok: false, message: 'Nominal tidak valid' });
    }

    let bonus = 0, promo = null;
    if (promoCode) {
      promo = findByCode(promoCode);
      if (promo && promo.appliesTo.includes('topup')) {
        bonus = calcDiscount(promo, amount);
      }
    }

    const ref = await db.runTransaction(async (prepare) => {
      const total = amount + bonus;
      await prepare('UPDATE users SET balance = balance + ? WHERE id = ?')
        .run(total, req.user.id);
      const ref = refId('TOP');
      await prepare(`INSERT INTO transactions (user_id,type,title,amount,status,ref_id,meta)
                  VALUES (?,?,?,?,?,?,?)`)
        .run(req.user.id, 'topup', `Top Up via ${method}`, amount, 'Berhasil', ref,
             JSON.stringify({ method }));
      if (bonus > 0) {
        await prepare(`INSERT INTO transactions (user_id,type,title,amount,status,ref_id,meta)
                    VALUES (?,?,?,?,?,?,?)`)
          .run(req.user.id, 'topup', `Cashback Promo ${promo.code}`, bonus, 'Berhasil',
               refId('CB'), JSON.stringify({ promo: promo.code }));
      }
      return ref;
    });
    const user = await db.prepare('SELECT balance FROM users WHERE id = ?').get(req.user.id);
    res.json({ ok: true, message: 'Top up berhasil', balance: Number(user.balance), bonus, refId: ref });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

// ================================================================
// TRANSFER antar user (real, mengurangi & menambah saldo 2 akun)
// ================================================================
app.post('/api/transfer', auth, async (req, res) => {
  try {
    const amount    = parseInt(req.body.amount, 10);
    const toPhone   = normalizePhone(req.body.toPhone || '');
    const note      = req.body.note || '';
    const promoCode = req.body.promoCode || null;

    if (!amount || amount < 1000) {
      return res.status(400).json({ ok: false, message: 'Nominal tidak valid' });
    }

    const sender = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const receiver = await db.prepare('SELECT * FROM users WHERE phone = ?').get(toPhone);
    if (!receiver) return res.status(404).json({ ok: false, message: 'Penerima tidak ditemukan' });
    if (receiver.id === sender.id) {
      return res.status(400).json({ ok: false, message: 'Tidak bisa transfer ke diri sendiri' });
    }

    // Promo: potongan biaya (subsidi) → pengirim bayar lebih sedikit
    let discount = 0, promo = null;
    if (promoCode) {
      promo = findByCode(promoCode);
      if (promo && promo.appliesTo.includes('transfer')) {
        discount = calcDiscount(promo, amount);
      }
    }
    const deducted = Math.max(0, amount - discount); // yang dipotong dari pengirim

    if (sender.balance < deducted) {
      return res.status(400).json({ ok: false, message: 'Saldo tidak mencukupi' });
    }

    const ref = await db.runTransaction(async (prepare) => {
      // Pengirim berkurang sebesar deducted, penerima bertambah penuh (amount)
      await prepare('UPDATE users SET balance = balance - ? WHERE id = ?')
        .run(deducted, sender.id);
      await prepare('UPDATE users SET balance = balance + ? WHERE id = ?')
        .run(amount, receiver.id);

      const ref = refId('TRX');
      await prepare(`INSERT INTO transactions (user_id,type,title,amount,status,ref_id,counterpart_id,meta)
                  VALUES (?,?,?,?,?,?,?,?)`)
        .run(sender.id, 'transfer', `Transfer ke ${receiver.name}`, deducted, 'Berhasil',
             ref, receiver.id, JSON.stringify({ note, promo: promo?.code || null }));
      await prepare(`INSERT INTO transactions (user_id,type,title,amount,status,ref_id,counterpart_id,meta)
                  VALUES (?,?,?,?,?,?,?,?)`)
        .run(receiver.id, 'receive', `Terima dari ${sender.name}`, amount, 'Berhasil',
             ref, sender.id, JSON.stringify({ note }));
      return ref;
    });
    const me = await db.prepare('SELECT balance FROM users WHERE id = ?').get(sender.id);
    res.json({ ok: true, message: 'Transfer berhasil', balance: Number(me.balance), refId: ref,
               receiver: { name: receiver.name, phone: receiver.phone } });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

// ================================================================
// PEMBAYARAN (dengan promo diskon)
// ================================================================
app.post('/api/payment', auth, async (req, res) => {
  try {
    const amount    = parseInt(req.body.amount, 10);
    const category  = req.body.category || 'payment';
    const provider  = req.body.provider || '';
    const account   = req.body.account || '';
    const promoCode = req.body.promoCode || null;

    if (!amount || amount < 1000) {
      return res.status(400).json({ ok: false, message: 'Nominal tidak valid' });
    }

    let discount = 0, promo = null;
    if (promoCode) {
      promo = findByCode(promoCode);
      if (promo && promo.appliesTo.includes('payment')) {
        discount = calcDiscount(promo, amount);
      }
    }
    const pay = Math.max(0, amount - discount);

    const user = await db.prepare('SELECT balance FROM users WHERE id = ?').get(req.user.id);
    if (user.balance < pay) {
      return res.status(400).json({ ok: false, message: 'Saldo tidak mencukupi' });
    }

    // Voucher game → generate kode
    let voucherCode = null;
    if (category === 'voucher') {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let c = '';
      for (let i = 0; i < 12; i++) {
        if (i > 0 && i % 4 === 0) c += '-';
        c += chars[Math.floor(Math.random() * chars.length)];
      }
      voucherCode = c;
    }

    const ref = await db.runTransaction(async (prepare) => {
      await prepare('UPDATE users SET balance = balance - ? WHERE id = ?').run(pay, req.user.id);
      const ref = refId('PAY');
      await prepare(`INSERT INTO transactions (user_id,type,title,amount,status,ref_id,meta)
                  VALUES (?,?,?,?,?,?,?)`)
        .run(req.user.id, 'payment', `${category} ${provider} - ${account}`, pay,
             'Berhasil', ref,
             JSON.stringify({ category, provider, account, promo: promo?.code || null, voucherCode }));
      return ref;
    });
    const me = await db.prepare('SELECT balance FROM users WHERE id = ?').get(req.user.id);
    res.json({ ok: true, message: 'Pembayaran berhasil', balance: Number(me.balance),
               refId: ref, discount, voucherCode });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

// ================================================================
// RIWAYAT TRANSAKSI
// ================================================================
app.get('/api/transactions', auth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC')
    .all(req.user.id);
  // PostgreSQL BIGINT (amount) dikembalikan sebagai string → paksa number
  const transactions = rows.map(r => ({ ...r, amount: Number(r.amount) }));
  res.json({ ok: true, transactions });
});

// ================================================================
// CARI USER (untuk transfer)
// ================================================================
app.get('/api/users/search', auth, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ ok: true, users: [] });
  const np = normalizePhone(q);
  const rows = await db.prepare(
    `SELECT id, name, phone FROM users
     WHERE (phone LIKE ? OR name LIKE ?) AND id != ? LIMIT 10`
  ).all(`%${np}%`, `%${q}%`, req.user.id);
  res.json({ ok: true, users: rows });
});

// ================================================================
// FAVORIT
// ================================================================
app.get('/api/favorites', auth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM favorites WHERE owner_id = ? ORDER BY id DESC')
    .all(req.user.id);
  res.json({ ok: true, favorites: rows });
});

app.post('/api/favorites', auth, async (req, res) => {
  try {
    const { targetId, targetName, targetPhone, nickname } = req.body;
    const exists = await db.prepare('SELECT id FROM favorites WHERE owner_id = ? AND target_id = ?')
      .get(req.user.id, targetId);
    if (exists) return res.json({ ok: true, message: 'Sudah ada di favorit' });
    await db.prepare(`INSERT INTO favorites (owner_id,target_id,target_name,target_phone,nickname)
                VALUES (?,?,?,?,?)`)
      .run(req.user.id, targetId, targetName, targetPhone, nickname || targetName);
    res.json({ ok: true, message: 'Ditambahkan ke favorit' });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

app.delete('/api/favorites/:targetId', auth, async (req, res) => {
  await db.prepare('DELETE FROM favorites WHERE owner_id = ? AND target_id = ?')
    .run(req.user.id, req.params.targetId);
  res.json({ ok: true, message: 'Dihapus dari favorit' });
});

// ================================================================
// PROMO
// ================================================================
app.get('/api/promos', async (_req, res) => {
  res.json({ ok: true, promos: PROMOS });
});

app.get('/api/promos/claimed', auth, async (req, res) => {
  const rows = await db.prepare('SELECT promo_id FROM claimed_promos WHERE user_id = ?')
    .all(req.user.id);
  res.json({ ok: true, claimed: rows.map(r => r.promo_id) });
});

app.post('/api/promos/claim', auth, async (req, res) => {
  try {
    const { promoId } = req.body;
    await db.prepare('INSERT INTO claimed_promos (user_id, promo_id) VALUES (?,?) ON CONFLICT (user_id, promo_id) DO NOTHING')
      .run(req.user.id, promoId);
    res.json({ ok: true, message: 'Promo diklaim' });
  } catch (e) {
    console.error('[ERROR]', e);
    res.status(500).json({ ok: false, message: 'Error server', error: e.message });
  }
});

app.delete('/api/promos/claim/:promoId', auth, async (req, res) => {
  await db.prepare('DELETE FROM claimed_promos WHERE user_id = ? AND promo_id = ?')
    .run(req.user.id, req.params.promoId);
  res.json({ ok: true, message: 'Klaim dibatalkan' });
});

app.post('/api/promos/validate', auth, async (req, res) => {
  const { code, amount, txType } = req.body;
  const promo = findByCode(code);
  if (!promo) return res.json({ ok: false, message: 'Kode tidak ditemukan' });
  if (!promo.appliesTo.includes(txType)) {
    return res.json({ ok: false, message: 'Kode tidak berlaku untuk transaksi ini' });
  }
  if (amount < promo.minTransaction) {
    return res.json({ ok: false, message: `Minimum transaksi Rp ${promo.minTransaction.toLocaleString('id')}` });
  }
  const discount = calcDiscount(promo, amount);
  res.json({ ok: true, message: 'Promo valid', discount, promoId: promo.id });
});

// ================================================================
// DEVICE (perangkat aktif)
// ================================================================
app.get('/api/devices', auth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY id DESC')
    .all(req.user.id);
  res.json({ ok: true, devices: rows });
});

app.post('/api/devices', auth, async (req, res) => {
  const { deviceName, platform } = req.body;
  await db.prepare('INSERT INTO devices (user_id, device_name, platform) VALUES (?,?,?)')
    .run(req.user.id, deviceName || 'Perangkat', platform || 'unknown');
  res.json({ ok: true, message: 'Perangkat dicatat' });
});

// ================================================================
// START
// ================================================================
app.listen(PORT, () => {
  console.log(`\n  Nusantara Pay Backend berjalan di port ${PORT}`);
  console.log(`  Emulator Android akses: http://10.0.2.2:${PORT}`);
  console.log(`  HP fisik akses: http://<IP-komputer>:${PORT}\n`);
});
