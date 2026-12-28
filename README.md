# KAFE KITA — Sistem QR Self-Service Ordering, POS Kasir & Kitchen Display System (KDS)

Sistem pemesanan mandiri berbasis **QR Code per meja** yang terintegrasi langsung dengan **POS Kasir**, **Kitchen Display System (KDS)**, dan **Dashboard Admin**. Dibangun dengan performa tinggi menggunakan **Laravel for Rust**, **PostgreSQL**, **Inertia v3**, **React 19**, **TypeScript**, dan **Tailwind CSS v4**.

> Ingin memahami konsep, alur operasional harian, dan cara menjalankan sistem dari nol? Baca panduan lengkap di **[docs/PANDUAN_SISTEM.md](docs/PANDUAN_SISTEM.md)**.

---

## Fitur Utama

### 1. Pelanggan — Mobile Web (`/order/{qr_token}`)
- **Tanpa Login & Tanpa Instal Aplikasi**: Pelanggan cukup scan QR Code di meja untuk membuka katalog menu.
- **Katalog Menu & Filter Kategori**: Grid menu responsif dengan foto, harga, label **Habis** otomatis, dan filter kategori.
- **Keranjang & Catatan per Item**: Tambah/kurangi jumlah item, tulis catatan khusus (mis. *tanpa gula*, *less ice*), serta estimasi subtotal, pajak, dan service charge.
- **Halaman Status Real-Time (`/order/status/{status_token}`)**: Menampilkan kode pesanan (`A-001`), hitung mundur batas pembayaran 15 menit, progres dapur (*Menunggu Pembayaran → Diterima → Sedang Dimasak → Pesanan Siap → Selesai*), dan opsi batalkan pesanan sebelum dibayar.

### 2. Kasir POS (`/kasir` & `/kasir/riwayat`)
- **Antrean Split-Pane Real-Time**: Daftar pesanan masuk di kiri (dengan notifikasi suara & filter status) dan detail pembayaran di kanan.
- **Verifikasi Pembayaran Tunai & QRIS Manual**: Input **Uang Diterima** dengan format pemisah ribuan otomatis (`200.000`) & hitung kembalian langsung, atau konfirmasi dana QRIS masuk.
- **Kontrol Stok Cepat (*Menu Habis*)**: Kasir dapat langsung menandai menu habis dari drawer agar checkout baru segera diblokir.
- **Tolak Pesanan & Void/Refund 2 Langkah**: Penolakan wajib disertai alasan; pembatalan pesanan yang sudah dibayar menggunakan konfirmasi 2 langkah dengan pencatatan refund manual.
- **Riwayat Transaksi (`/kasir/riwayat`)**: Rekap penjualan, refund terpisah, dan total bersih (net) per rentang tanggal (WIB).

### 3. Kitchen Display System — KDS (`/dapur`)
- **Tampilan Gelap Kontras Tinggi (FIFO)**: Dirancang untuk tablet/monitor dapur agar mudah dibaca dari jarak jauh, berurutan dari pesanan terlama (*First-In, First-Out*).
- **Timer Pesanan & Peringatan Keterlambatan**: Timer berjalan tiap detik (berubah kuning >10 menit, merah >15 menit) dilengkapi jam real-time waktu setempat.
- **Progres 1 Sentuhan**: `MULAI MASAK` → `SELESAI / SIAP` → `SUDAH DIANTAR`.
- **Mode *Always On* (Wake Lock)**: Mencegah layar tablet dapur mati otomatis, plus banner merah 30 detik + bunyi peringatan jika ada pesanan yang di-void kasir.

### 4. Admin Dashboard (`/admin`)
- **Ringkasan Penjualan Hari Ini**: Total penjualan dibayar hari ini (WIB), jumlah menu, meja aktif, dan tarif pajak.
- **Kelola Menu (`/admin/menus`)**: Tambah/ubah/hapus menu, **upload foto langsung (PNG/JPG/WebP maks. 4 MB)** dengan pratinjau, serta switch toggle instan **Tersedia / Habis**.
- **Kelola Meja & QR Code (`/admin/tables`)**: Tambah/ubah meja, cetak QR satuan atau massal, dan **Regenerate QR** yang langsung menonaktifkan token lama. URL QR otomatis mengikuti domain & protokol HTTPS aktif.
- **Pengaturan Pajak & Service (`/admin/settings`)**: Konfigurasi persentase pajak & service charge berbasis integer (*basis points*) lengkap dengan simulasi perhitungan.
- **Manajemen Staf (`/admin/users`)**: Buat akun Kasir, Dapur, dan Admin; menonaktifkan akun langsung memutus sesi staf terkait.

---

## Alur Kerja Sistem

```mermaid
flowchart LR
    A[Pelanggan Scan QR Meja] --> B[Pilih Menu & Checkout]
    B --> C[Status: MENUNGGU PEMBAYARAN<br/>Kode A-001 · Batas 15 menit]
    C -->|Bayar di Kasir| D[Kasir POS: Verifikasi Tunai / QRIS]
    C -->|Lewat 15 menit / Batal| X[Kedaluwarsa / Dibatalkan]
    D -->|Tolak| X
    D -->|Terima & Bayar| E[Dapur KDS: Tiket BARU - FIFO]
    E -->|Mulai Masak| F[Dapur KDS: DIMASAK]
    F -->|Selesai / Siap| G[Dapur KDS / Kasir: SIAP]
    G -->|Sudah Diantar| H[SELESAI]
```

---

## Tech Stack

| Lapisan | Teknologi |
| --- | --- |
| Backend | Rust (Edition 2024), Laravel for Rust (`0.7`) |
| Database | PostgreSQL 16 |
| Frontend | Inertia v3, React 19, TypeScript 5.9, Tailwind CSS v4 |
| Build & Tooling | Vite Plus (`vp`), Cargo, Docker Compose |

---

## Prasyarat

- **Rust** toolchain (`1.99+`) & `cargo`
- **Node.js** (`22.18+` / `24+`) & `npm`
- **PostgreSQL 16** (atau **Docker** + `docker compose`)

---

## Instalasi & Menjalankan Secara Lokal

### 1. Clone repository & salin konfigurasi environment
```bash
git clone https://github.com/GaassXX/kafe-kita-pos.git
cd kafe-kita-pos
cp .env.example .env
```

### 2. Jalankan PostgreSQL
Jika menggunakan Docker:
```bash
docker compose up -d
```
Sesuaikan `DATABASE_URL` di `.env` (default Docker Compose):
```env
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/laravel
```

### 3. Install dependensi frontend & generate application key
```bash
npm install
cargo run -- key:generate
```

### 4. Jalankan migrasi & seeder data awal
```bash
cargo run -- migrate
cargo run -- db:seed
```

### 5. Jalankan aplikasi
- **Mode Development (dengan HMR Vite)**:
  ```bash
  npm run dev
  ```
  Buka `http://localhost:8000` di browser (otomatis mengarah ke `/login`).

- **Mode Produksi / Demo Online (mis. via ngrok)**:
  ```bash
  npm run build
  cargo run
  ```
  > **Penting saat memakai ngrok / reverse proxy**: Jangan jalankan `npm run dev:vite` bersamaan agar file `public/hot` tidak terbuat. Cukup jalankan `npm run build` sekali lalu jalankan server backend (`cargo run` atau `npm run dev:server`). Aplikasi sudah mengaktifkan `trust_proxies` sehingga redirect login dan URL QR meja otomatis menggunakan `https://` dari domain ngrok/proxy Anda.

---

## Akun Demo Bawaan (Seeder Lokal)

Password untuk semua akun demo: **`password`**

| Peran | Email | Halaman Utama |
| --- | --- | --- |
| **Admin** | `admin@example.com` | `/admin` (bisa mengakses `/kasir` dan `/dapur`) |
| **Kasir** | `kasir@example.com` | `/kasir` & `/kasir/riwayat` |
| **Dapur** | `dapur@example.com` | `/dapur` |

---

## Pengujian & Verifikasi

```bash
# Test backend Rust (auth, checkout, kasir, dapur, void/refund, admin)
cargo test

# Lint Rust
cargo clippy --all-targets

# Typecheck & lint frontend
npm run types:check
npm run check

# Build aset produksi
npm run build
```

---

## Dokumentasi Lanjutan

- **[docs/PANDUAN_SISTEM.md](docs/PANDUAN_SISTEM.md)** — Penjelasan lengkap konsep sistem dari dasar, alur operasional setiap peran, arsitektur keamanan & integritas transaksi, hingga panduan troubleshooting.

## Lisensi

Proyek ini dirilis di bawah lisensi [MIT](LICENSE.md).
