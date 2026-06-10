# Backend Dayat Pay

Backend lengkap untuk aplikasi e-wallet Dayat Pay. Dibuat dengan Node.js +
Express + SQLite (better-sqlite3). Mencakup SEMUA fitur aplikasi.

## Fitur yang dicakup

- Registrasi & login (password di-hash dengan bcrypt, sesi pakai JWT)
- OTP via WhatsApp (Fonnte) — atau mode dev tanpa WA
- Profil: ubah nama/email/foto, set & verifikasi PIN, ganti password
- Saldo
- Top Up (dengan promo cashback)
- Transfer antar user (REAL — saldo 2 akun berubah, lintas HP)
- Pembayaran semua kategori (listrik, pulsa, voucher game dgn kode, dll)
- Promo: daftar, klaim, batal klaim, validasi & hitung diskon
- Favorit transfer
- Riwayat transaksi
- Cari user (untuk transfer)
- Catatan perangkat aktif

## Cara menjalankan

1. Install Node.js (versi 18+).

2. Masuk ke folder backend, install dependency:
   ```
   cd backend
   npm install
   ```

3. Salin file konfigurasi:
   ```
   cp .env.example .env
   ```
   Edit `.env`:
   - `JWT_SECRET` → ganti dengan string acak panjang
   - `FONNTE_TOKEN` → isi kalau mau OTP betulan via WhatsApp. Kosongkan
     untuk mode dev (OTP dikembalikan di response, tidak dikirim WA).

4. Jalankan server:
   ```
   npm start
   ```
   Server jalan di `http://localhost:3000`.

## Menghubungkan ke aplikasi Flutter

Di file `lib/services/api_service.dart`, ubah `baseUrl`:

- **Emulator Android**: `http://10.0.2.2:3000` (default, sudah diset)
- **HP fisik**: `http://<IP-komputer-kamu>:3000`
  - Cari IP komputer: jalankan `ipconfig` (Windows) atau `ifconfig` (Mac/Linux),
    cari IPv4 (misal `192.168.1.5`).
  - HP dan komputer HARUS di WiFi yang sama.
  - Contoh: `static const String baseUrl = 'http://192.168.1.5:3000';`
- **Produksi**: deploy ke server (Railway, Render, VPS) lalu pakai domain HTTPS.

## Catatan keamanan untuk HP fisik

Android 9+ memblokir HTTP (non-HTTPS) secara default. Untuk testing dengan HP
fisik, tambahkan di `android/app/src/main/AndroidManifest.xml` pada tag
`<application>`:

```xml
android:usesCleartextTraffic="true"
```

(Sudah disertakan di AndroidManifest contoh. Untuk produksi gunakan HTTPS &
hapus baris ini.)

## Struktur endpoint (semua di-prefix /api)

```
POST /auth/register      POST /auth/login
POST /auth/send-otp      POST /auth/verify-otp
GET  /user/me            PUT  /user/profile
PUT  /user/pin           POST /user/verify-pin     PUT /user/password
GET  /balance
POST /topup              POST /transfer            POST /payment
GET  /transactions       GET  /users/search
GET  /favorites          POST /favorites           DELETE /favorites/:id
GET  /promos             GET  /promos/claimed
POST /promos/claim       DELETE /promos/claim/:id  POST /promos/validate
GET  /devices            POST /devices
```

## Database

Data tersimpan di file `dayatpay.db` (SQLite) yang otomatis dibuat saat server
pertama dijalankan. Untuk reset data, hapus file `dayatpay.db` lalu restart.
