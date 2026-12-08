# PesanWarjo: Katalog Menu & Pemesanan Warjo

Web app untuk pelanggan Warjo memesan sendiri (makan di tempat lewat QR meja, atau bawa pulang), plus panel admin untuk kasir/dapur.

- **`index.html`**: halaman pelanggan
- **`admin.html`**: panel admin (Pesanan · Menu · Laporan · QR Meja · Pengaturan)

Tanpa framework, tanpa build step. Cukup HTML + CSS + JavaScript, bisa di-hosting di hosting statis mana pun.

---

## Dua mode data

| | **Mode lokal** (default) | **Mode Supabase** |
|---|---|---|
| Setup | Tidak perlu apa-apa | Isi `js/config.js` + jalankan `supabase/schema.sql` |
| Data disimpan di | Browser (localStorage) | Database Supabase (PostgreSQL) |
| Pesanan dari HP pelanggan sampai ke admin? | **Tidak**, hanya antar-tab di browser yang sama | **Ya**, realtime |
| Login admin | PIN (dikunci di browser itu saja) | Email + password Supabase Auth |
| Harga & stok dihitung di | Browser | Server (tidak bisa dimanipulasi) |
| Cocok untuk | Demo, uji coba, presentasi | Dipakai sungguhan di warung |

Mode dipilih otomatis: kalau `supabaseUrl` dan `supabaseAnonKey` di `js/config.js` terisi, aplikasi memakai Supabase.

---

## Menjalankan (mode lokal)

1. Buka `index.html` di browser untuk melihat katalog.
2. Buka `admin.html` di browser **yang sama**. Saat pertama kali, buat PIN admin (minimal 6 karakter).
3. Pesan dari katalog, dan pesanan muncul di tab Pesanan admin.

> Lebih baik jalankan lewat server lokal (bukan klik dua kali file), misalnya ekstensi **Live Server** di VS Code, atau `npx serve .` / `python -m http.server` di folder ini.

---

## Menyambungkan ke Supabase (supaya bisa dipakai sungguhan)

1. Buat akun & project gratis di <https://supabase.com>. Pilih region **Southeast Asia (Singapore)**.
2. Buka **SQL Editor → New query**, tempel seluruh isi `supabase/schema.sql`, lalu **Run**.
3. Buka **Project Settings → API**, salin **Project URL** dan **anon public key** ke `js/config.js`:
   ```js
   window.WARJO_CONFIG = {
     supabaseUrl: "https://xxxx.supabase.co",
     supabaseAnonKey: "eyJhbGciOi..."
   };
   ```
   Jangan pernah menaruh **service_role key** di file ini.
4. **Authentication → Users → Add user**: buat akun untuk **pemilik** (email + password).
5. Daftarkan akun itu sebagai pemilik. Di SQL Editor, jalankan (ganti emailnya):
   ```sql
   insert into public.admins (user_id, name, role)
   select id, 'Pemilik', 'owner' from auth.users where email = 'pemilik@contoh.com';
   ```
   Kasir dan dapur tidak perlu SQL: buat akunnya di **Authentication → Users → Add user**, lalu pemilik menambahkannya dari **admin → Pengguna** (isi email + pilih peran).
6. **Authentication → Sign In / Providers**: biarkan **Allow new users to sign up** tetap **menyala**, karena pelanggan mendaftar akun sendiri. Ini aman: akses admin hanya untuk akun yang ada di tabel `admins`.
   - Opsional: matikan **Confirm email** kalau tidak mau pelanggan harus klik link di email dulu sebelum bisa masuk.
   - **Authentication → URL Configuration**: isi **Site URL** dengan alamat web katalog (mis. `https://pesan.warjo.id/`), lalu tambahkan alamat yang sama di **Redirect URLs**. Link konfirmasi email dan link **lupa password** mengarah ke sana.
   - Opsional: **Authentication → Emails** untuk mengubah isi email "Reset Password" ke bahasa Indonesia. Server email bawaan Supabase dibatasi beberapa email per jam; untuk dipakai ramai, sambungkan SMTP sendiri (mis. Resend, Brevo).
7. Buka `admin.html`, login, lalu masuk ke tab **Menu** dan tekan **Muat menu awal** untuk mengisi 20 menu bawaan.

> Sudah pernah menjalankan `schema.sql` versi sebelumnya? **Jalankan ulang seluruh file.** Aman, karena tabel dan kolom baru (peran admin, pengeluaran, CRM, pesan kontak, ulasan, statistik pengunjung) ditambahkan tanpa menghapus data. Admin lama otomatis menjadi **Pemilik**.

Selesai. Pesanan dari HP mana pun langsung masuk ke admin.

---

## Hosting

Upload seluruh folder ini ke hosting statis, misalnya:
- **Netlify**: drag & drop folder di <https://app.netlify.com/drop>
- **Vercel**, **Cloudflare Pages**, atau **GitHub Pages**

Setelah punya alamat web (mis. `https://pesan.warjo.id/`), buka **admin → QR Meja**, isi alamat itu, tekan **Pakai alamat ini**, lalu **Cetak**. Tempel QR di tiap meja. Saat discan, katalog terbuka dengan nomor meja sudah terisi (`index.html?meja=5`).

---

## Fitur

### Pelanggan: tamu & member
- **Tamu (default)**: scan QR meja atau buka katalog langsung bisa pesan, bayar, dan lacak, tanpa daftar dan tanpa pop-up login.
- **Fitur khusus member** (bertanda 🔒 untuk tamu): Favorit, Riwayat Pesanan & Pesan Lagi, profil tersimpan (nama & WA terisi otomatis saat checkout), Poin Hadiah (segera hadir). Tamu yang menekan fitur ini diarahkan ke **Daftar / Masuk**.
- Daftar: nama, WhatsApp, email, password. Masuk: email + password.
- **Lupa password** (di halaman Masuk): mode Supabase mengirim link reset ke email, lalu pelanggan membuat password baru dan langsung masuk. Mode lokal (demo, tanpa server email) memverifikasi email + nomor WA yang didaftarkan.
- **Ganti password** dari menu Akun.
- Saat daftar/masuk, pesanan yang tadi dibuat sebagai tamu di HP itu dan menu yang baru ditekan ❤ otomatis masuk ke akun.
- Setelah pesan sebagai tamu, halaman sukses menawarkan daftar (tidak memaksa).
- Keluar: pesanan milik akun disembunyikan dari HP itu (aman kalau HP dipinjam).

| | Mode lokal | Mode Supabase |
|---|---|---|
| Akun disimpan di | Browser itu saja (demo) | Supabase Auth + tabel `customers` |
| Password | Di-hash SHA-256 di browser | Dikelola Supabase Auth |

### Pelanggan: memesan
- Pilih mode: makan di tempat (nomor meja) atau bawa pulang. Pilihannya diingat, dan QR meja mengisinya otomatis.
- Katalog dengan kategori, pencarian, badge Terlaris, harga coret untuk menu diskon, dan stok menipis/habis.
- Detail menu: level pedas, extra berbayar, catatan, jumlah (dibatasi stok).
- Keranjang yang menyesuaikan otomatis kalau stok/menu berubah, dan pelanggan diberi tahu.
- Voucher, biaya layanan, rincian total.
- Pembayaran: QRIS / Dompet Digital (menampilkan QRIS Warjo, lalu kasir memverifikasi) atau Tunai / Kartu Debit di kasir.
- Lacak status realtime: diterima → diproses → dibuat → siap → selesai, termasuk status bayar dan pemberitahuan kalau pesanan dibatalkan.
- Di luar jam buka: menu tetap bisa dilihat, tapi pemesanan diblokir.
- Navigasi bawah di HP, bisa dipakai dengan keyboard, fokus dijaga di dalam modal.

### Pelanggan: informasi & bantuan
- **Tentang Kami** (cerita, visi, misi, nilai), **Kontak Kami** (form pesan + peta Google Maps + alamat/telepon/email/Instagram), **FAQ** (accordion + pencarian), **Syarat & Ketentuan**, **Kebijakan Privasi**. Semua bisa dibuka dari menu Akun dan footer.
- **Testimoni**: rata-rata rating & sebaran bintang 1–5. Hanya **member** yang bisa menulis (rating + menu yang diulas + teks); pengelola bisa menyembunyikan ulasan.
- **Lacak Pesanan dengan nomor pesanan**: untuk pesanan dari HP lain. Isi nomor pesanan + nomor WhatsApp (atau nomor meja untuk makan di tempat).
- **Notifikasi** di menu Akun member: izin dikabari status pesanan via WhatsApp & info promo (opt-in).
- Tombol **Hapus** di halaman Favorit.
- Teks Tentang/FAQ/S&K/Privasi ada di `js/content.js`; nama usaha, alamat, kontak, peta, dan logo diatur di **admin → Pengaturan → Info usaha**.

### Admin: peran (RBAC)
Tiap orang punya login sendiri. Peran menentukan tab dan tombol yang tampil, dan **dicek juga di server** (RLS + trigger Supabase), bukan cuma disembunyikan.

| Fitur | Pemilik | Kasir | Dapur |
|---|:-:|:-:|:-:|
| Lihat pesanan & ubah status masak | ✓ | ✓ | ✓ |
| Tandai lunas, batalkan pesanan | ✓ | ✓ | – |
| Hapus pesanan | ✓ | – | – |
| Ubah stok & tampil/sembunyi menu | ✓ | ✓ | ✓ |
| Tambah/ubah/hapus menu, kategori | ✓ | – | – |
| Laporan penjualan, QR meja | ✓ | ✓ | – |
| Pelanggan & CRM, pesan masuk, ulasan | ✓ | ✓ | – |
| Keuangan, pengaturan, kelola pengguna, hapus akun pelanggan | ✓ | – | – |

Mode lokal: tiap pengguna punya PIN sendiri. Mode Supabase: email + password Supabase Auth.

### Admin: tab
- **Pesanan**: label **Member** / **Tamu**, statistik hari ini (pendapatan hanya dari yang **lunas**), filter, ubah status, **Tandai lunas**, **Batalkan** (stok dikembalikan), tombol **WhatsApp**, bunyi saat ada pesanan baru, **peringatan stok menipis** (≤ 5).
- **Menu**: tambah/ubah/hapus, stok cepat, tampil/sembunyi, diskon % dengan tanggal berakhir, extra, kata kunci, foto, **Muat menu awal**.
- **Kategori**: tambah/ubah/hapus, urutan, ikon atau gambar, tanda level pedas. Kategori yang masih dipakai menu harus dipindahkan dulu sebelum dihapus.
- **Laporan**: periode hari ini / 7 / 30 hari / semua, **grafik tren pendapatan**, pengunjung katalog & konversi, menu terlaris, metode bayar, tabel per hari, **unduh CSV**.
- **Keuangan**: catat **pengeluaran** (bahan baku, gaji, sewa, gas, dll.), **laporan laba/rugi**, **buku besar kas otomatis** (pesanan lunas = kas masuk, pengeluaran = kas keluar, saldo berjalan), grafik pendapatan vs pengeluaran, unduh CSV.
- **Pelanggan & CRM**: gabungan member + pelanggan tamu (dikenali dari nomor WA) + prospek yang ditambah manual. **Segmentasi otomatis** (VIP, Langganan, Baru, Pasif, Prospek), riwayat pesanan, **riwayat interaksi** (catatan + pesan kontak + ulasan), label, filter "mau info promo" + salin nomor WA, unduh CSV. Sub-tab **Pesan masuk** (dari form Kontak: baru/dibalas/selesai, balas via WA/email) dan **Ulasan** (tampilkan/sembunyikan/hapus).
- **QR Meja**: QR untuk semua meja, siap cetak.
- **Pengguna**: tambah/ubah/hapus pengguna dan perannya, tabel hak akses.
- **Pengaturan**: info usaha (nama, tagline, alamat, telepon, email, Instagram, lokasi peta), **logo & favicon**, jam buka, jumlah meja, biaya layanan, estimasi, voucher, gambar QRIS.
- **Akun saya** (tombol di header): ganti PIN / password sendiri.

---

## Aturan bisnis (bisa diubah di admin → Pengaturan)

| Aturan | Bawaan |
|---|---|
| Biaya layanan | Rp2.000 per pesanan |
| Jumlah meja | 14 |
| Jam buka | 24 jam |
| Estimasi waktu | 10 menit + 2 menit × pesanan yang sedang antre |
| Jeda minimal jam ambil (bawa pulang) | 15 menit dari sekarang |
| Voucher | `WARJO5` potongan Rp5.000 |
| Diskon menu | Diatur per menu (bawaan: Nasi Goreng 30% s.d. 31 Des 2026) |

```
Total = max(0, Subtotal − Diskon menu − Voucher) + Biaya layanan
Subtotal = Σ (harga menu + extra) × jumlah
Diskon menu = Σ (harga menu × diskon%) × jumlah    ← extra tidak didiskon
```
Nomor pesanan: `WJ-MMDD-NNN`, urut per hari (mis. `WJ-1205-001`).

---

## Struktur folder

```
index.html            halaman pelanggan
admin.html            panel admin
css/app.css           gaya halaman pelanggan
css/admin.css         gaya panel admin
js/config.js          ← isi di sini untuk mode Supabase
js/shared.js          aturan bisnis & helper bersama (harga, validasi, jam buka, status)
js/menu-seed.js       20 menu awal
js/store.js           lapisan data: mode lokal & mode Supabase
js/app.js             logika halaman pelanggan
js/admin.js           logika panel admin (pesanan, menu, kategori, laporan, pengguna, pengaturan)
js/admin-erp.js       tab Keuangan dan Pelanggan & CRM
js/content.js         teks Tentang Kami, FAQ, Syarat & Ketentuan, Kebijakan Privasi
supabase/schema.sql   tabel, keamanan (RLS), fungsi server
img/                  logo, ikon, latar
img/menu/             foto menu (640px, JPEG)
docs/PRD.md           dokumen kebutuhan produk
```

### Catatan untuk developer
Beberapa aturan sengaja ditulis di dua tempat, karena di mode Supabase server harus menghitung ulang. Kalau mengubah salah satu, ubah pasangannya juga:

| JavaScript (`js/shared.js`) | SQL (`supabase/schema.sql`) |
|---|---|
| `priceLines()` | bagian harga di `place_order()` |
| `validateOrderInput()` | bagian validasi di `place_order()` |
| `isOpenMinute()` | `warjo_is_open()` |
| `PERMS` / `can()` | `has_role()`, policy RLS, trigger `orders_guard` & `menu_guard` |
| `trackMatches()` | `track_order()` |
| `isSpicyCategory()` | cek pedas di `place_order()` |
| `DEFAULT_SETTINGS` | `insert into public.settings` |

---

## Pembayaran online otomatis (opsional, belum dibuat)

Sekarang QRIS memakai gambar **QRIS statis** dari bank/e-wallet. Kasir mencocokkan mutasi lalu menekan **Tandai lunas**. Cara ini umum di warung dan tanpa biaya.

Kalau nanti ingin pembayaran terverifikasi otomatis (QRIS dinamis per pesanan), pakai payment gateway seperti **Midtrans** atau **Xendit**:
1. Daftar akun merchant (butuh data usaha).
2. Buat **Supabase Edge Function** `create-payment` yang memanggil API gateway dengan *server key* (disimpan sebagai secret, **bukan** di `config.js`) lalu mengembalikan QR / link bayar.
3. Buat Edge Function `payment-webhook` yang menerima notifikasi dari gateway, memverifikasi tanda tangannya, lalu mengubah `orders.payment_status` menjadi `paid`.
4. Di `js/app.js`, halaman Pembayaran memanggil `create-payment` untuk pelanggan yang memilih QRIS.

Status pesanan di admin & pelanggan sudah membaca `payment_status`, jadi tidak perlu mengubah bagian lain.

---

## Keterbatasan yang diketahui

- **Mode lokal bukan untuk produksi**: data hanya ada di satu browser dan PIN bisa dilewati oleh orang yang paham DevTools. Pakai mode Supabase untuk dipakai sungguhan.
- Jam ambil bawa pulang hanya untuk hari yang sama.
- Akun pelanggan di mode lokal hanya ada di browser itu (demo); lupa password di mode ini cukup dengan email + nomor WA, jadi jangan dipakai untuk data sungguhan.
- Riwayat member menampilkan 50 pesanan terakhir.
- Laporan di mode Supabase memuat pesanan 90 hari terakhir.
- Poin Hadiah belum dibuat (ditandai "segera hadir").
- Lacak pesanan dengan **nomor meja** lebih lemah dari nomor WA (nomor meja mudah ditebak); hasilnya tidak memuat nomor WA atau token pesanan.
- Laporan keuangan memakai basis kas sederhana (tanpa pajak, penyusutan, HPP per menu). Stok bahan baku belum dicatat.
- Statistik pengunjung dihitung sekali per sesi browser per hari, tanpa identitas.
- Teks Syarat & Ketentuan dan Kebijakan Privasi adalah template; sesuaikan dengan praktik usaha sebelum dipakai resmi.
