# Panduan Konsep & Operasional Sistem KAFE KITA POS

Dokumen ini menjelaskan **konsep kerja sistem dari dasar** hingga **panduan operasional sehari-hari** untuk pemilik usaha, tim operasional (Admin, Kasir, Dapur), maupun developer/pembeli yang ingin mengoperasikan atau mengembangkan sistem ini.

---

## 1. Konsep Dasar Sistem

**KAFE KITA POS** dirancang untuk menyelesaikan masalah umum di kafe dan restoran: antrean panjang di kasir saat pelanggan memilih menu, kesalahan catat pesanan, serta komunikasi yang lambat antara kasir dan dapur.

Prinsip inti yang digunakan sistem ini adalah **Self-Order, Pay-First, Kitchen-FIFO**:

1. **Self-Order via QR Meja (Tanpa Login)**
   - Setiap meja fisik memiliki **QR Code unik** berisi token acak kriptografis (43 karakter), bukan nomor meja biasa yang mudah ditebak.
   - Pelanggan memindai QR dengan kamera HP dan langsung melihat menu terbaru.
   - Pelanggan memilih item, menambahkan catatan (*tanpa gula*, *pedas sedang*, dll.), lalu menekan **Pesan Sekarang**.

2. **Pay-First di Kasir (Anti Order Fiktif)**
   - Pesanan yang baru dibuat berstatus **`Menunggu Pembayaran`** dan mendapat kode antrean pendek seperti **`A-001`**, **`A-002`**, dst. (reset otomatis setiap hari berdasarkan tanggal bisnis WIB).
   - Pesanan **belum masuk ke layar Dapur** sebelum Kasir menerima pembayaran (Tunai atau QRIS Manual).
   - Jika pelanggan tidak membayar dalam **15 menit**, pesanan otomatis kedaluwarsa sehingga tidak menumpuk di antrean.

3. **Kitchen Display System (KDS) — FIFO**
   - Begitu Kasir klik **TERIMA & BAYAR**, pesanan otomatis muncul di layar Dapur (`/dapur`) secara berurutan dari yang paling lama masuk (*First-In, First-Out*).
   - Koki tidak perlu kertas struk dapur: cukup sentuh **MULAI MASAK** → **SELESAI / SIAP** → **SUDAH DIANTAR**.
   - Setiap perubahan status di dapur langsung terlihat secara otomatis di HP pelanggan dan layar Kasir.

---

## 2. Siklus Hidup Pesanan (Order Lifecycle)

Setiap pesanan memiliki dua status utama yang berjalan selaras:
- **`order_status`**: `waiting` (menunggu bayar) → `accepted` (dibayar & diproses) atau `cancelled` (batal/ditolak/kedaluwarsa/void).
- **`kitchen_status`** *(berjalan saat `order_status = accepted`)*: `pending` (BARU) → `cooking` (DIMASAK) → `ready` (SIAP) → `served` (SELESAI).

```mermaid
stateDiagram-v2
    [*] --> waiting: Pelanggan Checkout
    waiting --> cancelled: Batal Pelanggan / Ditolak Kasir / Lewat 15 Menit
    waiting --> pending: Kasir Terima & Bayar
    pending --> cooking: Dapur klik MULAI MASAK
    cooking --> ready: Dapur klik SELESAI / SIAP
    ready --> served: Dapur/Kasir klik SUDAH DIANTAR
    pending --> cancelled: Kasir Void & Refund
    cooking --> cancelled: Kasir Void & Refund
    ready --> cancelled: Kasir Void & Refund
    served --> [*]
```

---

## 3. Panduan Operasional Per Peran

### A. Persiapan Awal oleh Admin (`/admin`)

Sebelum toko buka pertama kali, Admin melakukan 4 langkah setup:

1. **Login sebagai Admin** di `/login` → diarahkan ke `/admin`.
2. **Atur Pajak & Service Charge (`/admin/settings`)**:
   - Masukkan persentase Pajak (mis. `11` untuk PPN 11%) dan Service Charge (mis. `0` atau `5`).
   - Perubahan tarif **hanya berlaku untuk pesanan baru** — transaksi lama tidak akan berubah.
3. **Input Daftar Menu (`/admin/menus`)**:
   - Isi Nama Menu, Kategori (mis. *Kopi*, *Non-Kopi*, *Makanan*), Harga, dan upload foto (**PNG / JPG / WebP**, maks. 4 MB).
   - Gunakan switch **Tersedia / Habis** kapan saja untuk mengaktifkan atau menonaktifkan stok menu secara instan.
4. **Buat Meja & Cetak QR Code (`/admin/tables`)**:
   - Tambah nomor meja (mis. `T01`, `T02`, dst.) dan klik **Cetak QR** atau **Cetak Semua QR Aktif**.
   - Tempel stiker/tent card QR di masing-masing meja.
   - Jika QR suatu meja rusak, hilang, atau disalahgunakan, klik **Regenerate QR** — QR lama langsung tidak berlaku (`404`).
5. **Buat Akun Staf (`/admin/users`)**:
   - Tambahkan akun terpisah untuk peran **Kasir** dan **Dapur**.
   - Jika staf berhenti bekerja, ubah status akun menjadi **Nonaktif** — sesi login staf tersebut akan langsung terputus.

---

### B. Alur Pelanggan (`/order/{qr_token}`)

1. Pelanggan scan QR di meja menggunakan kamera HP.
2. Pilih kategori menu (*Semua*, *Kopi*, *Makanan*, dll.), tekan **`+ Tambah`**, atur jumlah dengan `−` / `+`, dan isi catatan opsional jika perlu.
3. Tekan bar bawah **`X Item • Rp ... • Pesan Sekarang →`**, periksa ringkasan keranjang, lalu tekan **Pesan Sekarang**.
4. HP pelanggan otomatis berpindah ke halaman **Status Pesanan** (`/order/status/{status_token}`) yang menampilkan:
   - Kode pesanan besar (mis. **`A-012`**).
   - Status terkini dan sisa waktu pembayaran (15 menit).
   - Rincian item & total tagihan.
5. Pelanggan cukup menuju meja kasir dan menyebutkan kode **`A-012`** untuk membayar.
6. Setelah dibayar, halaman status di HP pelanggan akan otomatis diperbarui (*Diterima* → *Sedang Dimasak* → *Pesanan Siap* → *Selesai*).

---

### C. Operasional Kasir POS (`/kasir` & `/kasir/riwayat`)

1. **Menerima Pesanan Baru**:
   - Buka `/kasir` di tablet landscape atau komputer kasir.
   - Tab **Menunggu** menampilkan pesanan yang belum dibayar lengkap dengan bunyi notifikasi saat pesanan baru masuk.
   - Klik kartu pesanan (mis. `A-012`) untuk melihat rincian di panel kanan.
2. **Memproses Pembayaran**:
   - **Tunai**: Pilih **Tunai**, masukkan nominal di **Uang Diterima** (format titik ribuan otomatis, mis. `200.000`) untuk melihat kembalian langsung, lalu klik **TERIMA & BAYAR**.
   - **QRIS Manual**: Pilih **QRIS Manual**, minta pelanggan scan QRIS statis toko, pastikan dana masuk di mutasi/aplikasi merchant, centang *"Saya sudah cek dana QRIS masuk"*, lalu klik **TERIMA & BAYAR**.
3. **Menolak Pesanan**:
   - Jika pesanan tidak valid atau pelanggan batal di kasir, klik **TOLAK PESANAN**, isi alasan penolakan, lalu konfirmasi.
4. **Mengelola Stok Habis Cepat**:
   - Klik tombol **Menu Habis** di kanan atas untuk mematikan/menyalakan ketersediaan menu tanpa perlu pindah ke halaman Admin.
   - Jika ada pesanan lama yang memuat menu yang baru saja ditandai habis, sistem akan memunculkan dialog peringatan sebelum kasir menekan terima.
5. **Void & Refund (Pembatalan Setelah Bayar)**:
   - Jika pesanan sudah terlanjur dibayar namun bahan habis di dapur, buka detail pesanan tersebut lalu klik **Batalkan & Refund** (konfirmasi 2 langkah: isi alasan, metode refund Tunai/QRIS, dan nominal refund).
   - Pesanan otomatis hilang dari KDS dan memunculkan **banner merah + bunyi peringatan** di layar dapur agar koki berhenti memasak.
6. **Cek Rekap Penjualan (`/kasir/riwayat`)**:
   - Pilih rentang tanggal (WIB) untuk melihat **Total Penjualan**, **Total Refund** (tercatat terpisah sesuai tanggal refund), dan **Total Bersih (Net)**.

---

### D. Operasional Dapur — KDS (`/dapur`)

1. Buka `/dapur` di tablet atau monitor dapur.
2. Pastikan tombol **Always On** aktif agar layar tidak mati otomatis.
3. Setiap tiket menampilkan:
   - Nomor meja & kode pesanan (`MEJA #T05 | A-012`)
   - Timer berjalan (kuning >10 menit, merah >15 menit)
   - Badge status (`BARU`, `DIMASAK`, `SIAP`)
   - Daftar item beserta catatan pelanggan
4. Alur sentuh koki:
   - Tiket **`BARU`** → klik **`MULAI MASAK`**
   - Tiket **`DIMASAK`** → klik **`SELESAI / SIAP`**
   - Tiket **`SIAP`** → klik **`SUDAH DIANTAR`** (atau dapat juga ditandai dari Kasir)

---

## 4. Matriks Hak Akses (Role Matrix)

| Fitur / Halaman | Pelanggan (Publik) | Kasir | Dapur | Admin |
| --- | :---: | :---: | :---: | :---: |
| Scan QR, Lihat Menu, Checkout, Cek Status | Ya | Ya | Ya | Ya |
| Antrean Kasir (`/kasir`) & Terima/Tolak/Antar | - | Ya | - | Ya |
| Void & Refund (sebelum `served`) | - | Ya | - | Ya |
| Void & Refund (setelah `served`) | - | - | - | Ya |
| Toggle Menu Habis Cepat | - | Ya | - | Ya |
| Riwayat Transaksi (`/kasir/riwayat`) | - | Ya | - | Ya |
| Kitchen Display System (`/dapur`) | - | - | Ya | Ya |
| Dashboard, CRUD Menu, Meja/QR, Pajak, Staf (`/admin`) | - | - | - | Ya |

---

## 5. Keamanan & Integritas Data Transaksi

Sistem ini menerapkan beberapa standar keamanan produksi untuk mencegah kebocoran data dan selisih pembukuan:

- **Snapshot Harga & Pajak**: Saat pelanggan checkout, nama menu, harga satuan, tarif pajak (`tax_bp`), dan service (`service_bp`) disalin ke tabel pesanan. Mengubah harga menu atau tarif pajak di kemudian hari **tidak akan mengubah nominal transaksi lama**.
- **Perhitungan Integer Rupiah & Basis Points**: Semua harga disimpan sebagai integer (Rupiah) dan persentase pajak/service sebagai integer *basis points* (`11% = 1100 bp`) dengan pembulatan *half-up*, bebas dari error floating-point.
- **Idempotency Checkout**: Setiap submit pesanan membawa `Idempotency-Key` sehingga klik ganda atau jaringan lambat tidak membuat pesanan ganda.
- **Rate Limiting Checkout**: Dibatasi per IP dan per meja untuk mencegah spam pesanan.
- **Proteksi Hapus Data**: Menu atau meja yang sudah pernah tercatat dalam transaksi tidak dapat dihapus permanen (`ON DELETE RESTRICT`) agar histori laporan keuangan tetap utuh—cukup nonaktifkan meja atau tandai menu menjadi **Habis**.
- **Audit Log Status**: Setiap perpindahan status pesanan (termasuk siapa pelakunya dan alasannya) tercatat di `order_status_logs`.

---

## 6. Cara Menjalankan untuk Produksi / Demo Online

### Menjalankan di Server / VPS (Produksi)
1. Siapkan server Linux dengan PostgreSQL 16 dan reverse proxy (Nginx / Caddy / Cloudflare Tunnel) dengan HTTPS.
2. Set `.env` produksi:
   ```env
   APP_NAME="KAFE KITA"
   APP_ENV=production
   APP_DEBUG=false
   APP_URL=https://domain-kafe-anda.com
   DATABASE_URL=postgres://user:password@127.0.0.1:5432/kafe_kita
   ```
3. Build frontend & binary Rust mode release (jauh lebih cepat untuk verifikasi password bcrypt & trafik tinggi):
   ```bash
   npm ci
   npm run build
   cargo build --release
   ```
4. Jalankan migrasi & binary release:
   ```bash
   ./target/release/self-service migrate
   ./target/release/self-service
   ```

### Menjalankan Demo Online Sementara dengan ngrok
1. Build aset frontend terlebih dahulu:
   ```bash
   npm run build
   ```
2. Pastikan file `public/hot` **tidak ada** (jangan jalankan `npm run dev:vite`).
3. Jalankan server backend (`cargo run` atau `cargo run --release`) di port `8000`.
4. Jalankan ngrok di terminal lain:
   ```bash
   ngrok http 8000
   ```
5. Buka URL `https://....ngrok-free.dev` di browser. Login, redirect HTTPS, dan URL QR Code meja akan otomatis menyesuaikan domain ngrok.

---

## 7. Troubleshooting Umum

| Masalah | Penyebab | Solusi |
| --- | --- | --- |
| Halaman putih kosong saat dibuka lewat ngrok | File `public/hot` masih ada (dari `npm run dev`), sehingga browser mencoba memuat `http://localhost:5173`. | Stop `npm run dev`, hapus `public/hot`, jalankan `npm run build`, lalu jalankan hanya `cargo run`. |
| QR meja mengarah ke `localhost:8000` saat di-scan HP | Halaman `/admin/tables` dibuka lewat `localhost:8000`, bukan lewat domain ngrok/publik. | Buka `/admin/tables` menggunakan URL publik/ngrok (`https://...`), lalu cetak/scan ulang QR-nya. |
| Login terasa lambat (±2–3 detik) di lokal | Server berjalan di mode debug (`cargo run`) sehingga bcrypt belum teroptimasi. | Normal di mode debug; gunakan `cargo run --release` untuk performa produksi (<100 ms). |
| Layar KDS/Kasir menampilkan status `TERPUTUS` | Koneksi Wi-Fi/internet sementara putus atau server restart. | Aplikasi otomatis mencoba terhubung ulang tiap 3–15 detik dan menyinkronkan data begitu koneksi kembali. |
| Layar tablet dapur cepat mati | Fitur Wake Lock belum aktif atau dibatasi penghemat daya browser. | Sentuh tombol **Layar Auto / Always On** di kanan atas `/dapur` dan pastikan mode hemat baterai perangkat dimatikan. |
