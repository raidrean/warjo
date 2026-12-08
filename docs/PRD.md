# PRD: PesanWarjo (Katalog Menu & Pemesanan Warjo)

| | |
|---|---|
| **Produk** | PesanWarjo: katalog menu digital + pemesanan mandiri untuk Warjo |
| **Komponen** | Aplikasi pelanggan (`index.html`), Panel Admin (`admin.html`), database Supabase (opsional) |
| **Versi dokumen** | 3.0, 6 Desember 2026 (v2.2 + RBAC, keuangan, CRM, grafik, halaman informasi, testimoni, lacak pesanan, kategori; menindaklanjuti laporan penilaian dosen) |
| **Status** | Siap uji coba. Mode lokal sudah dites di browser; mode Supabase sudah ditulis lengkap tapi belum dijalankan di project Supabase sungguhan |

---

## 1. Ringkasan

Pelanggan Warjo membuka katalog (dari QR di meja atau link), memilih menu, lalu memesan untuk makan di tempat atau bawa pulang. Setelah itu mereka membayar (QRIS atau di kasir) dan melacak status pesanan. Kasir memakai Panel Admin untuk menerima pesanan secara realtime, memverifikasi pembayaran, memajukan status, mengelola menu & stok, melihat laporan, mencetak QR meja, dan mengatur aturan toko.

Aplikasi berjalan di dua mode data:
- **Lokal**: localStorage, tanpa server, untuk demo.
- **Supabase**: database + realtime + autentikasi, untuk produksi.

## 2. Masalah yang diselesaikan

| Masalah | Solusi |
|---|---|
| Pelanggan menunggu pelayan untuk pesan | Pesan mandiri lewat QR meja |
| Salah catat pesanan (pedas, extra, catatan) | Pilihan terstruktur, tercetak jelas di kartu pesanan admin |
| Pelanggan tidak tahu status pesanan | Halaman lacak realtime + status bayar |
| Menu habis tetap dipesan | Stok dikurangi atomik saat pesan; keranjang menyesuaikan otomatis |
| Rekap penjualan manual | Tab Laporan + ekspor CSV |

## 3. Tujuan & indikator (usulan, belum diukur)

| # | Tujuan | Indikator |
|---|---|---|
| G1 | Pesan mandiri | ≥ 60% pesanan dine-in lewat aplikasi |
| G2 | Kurangi salah pesanan | Komplain turun ≥ 50% |
| G3 | Transparansi status | Pertanyaan "pesanan saya mana?" turun |
| G4 | Stok akurat | 0 pesanan untuk menu habis |
| G5 | Nilai transaksi naik | Pemakaian extra/diskon/voucher & rata-rata nilai pesanan naik |

**Bukan tujuan versi ini:** delivery/ojol, program poin, multi-cabang, payment gateway otomatis.

## 4. Pengguna

| Persona | Kebutuhan |
|---|---|
| Pelanggan dine-in | Scan QR meja, pesan, diantar ke meja, bayar QRIS/kasir |
| Pelanggan takeaway | Pesan duluan, pilih jam ambil, dikabari via WhatsApp |
| Kasir | Pesanan masuk realtime + bunyi, verifikasi bayar, batalkan, laporan, pelanggan & pesan masuk |
| Dapur | Melihat pesanan & memajukan status masak, menandai stok habis |
| Pemilik | Semua akses: laporan & grafik, keuangan (pengeluaran, laba/rugi, buku besar), CRM, kategori, pengguna & peran, pengaturan |

## 5. Kebutuhan fungsional

### 5.1 Pelanggan

| ID | Kebutuhan |
|---|---|
| C-01 | Modal pilih mode muncul sekali di kunjungan pertama; pilihan diingat di perangkat. |
| C-02 | Link `index.html?meja=N` (dari QR meja) langsung mengisi mode makan di tempat & meja N tanpa modal. |
| C-03 | Indikator meja/mode di header bisa diklik untuk mengganti mode. |
| C-10 | Beranda: sapaan sesuai jam, kartu jam buka (dari pengaturan), kartu promo diskon tertinggi. |
| C-11 | Banner "sedang tutup" di luar jam buka; menu tetap bisa dilihat. |
| C-12 | Filter kategori (termasuk kategori baru dari admin) dan pencarian nama/kategori/deskripsi/kata kunci. |
| C-13 | Kartu menu: harga coret untuk menu diskon, badge Terlaris / Diskon X% / Sisa N / HABIS. Badge diskon **hanya** muncul kalau diskonnya benar-benar berlaku. |
| C-20 | Detail menu: level pedas (Makanan, Mie, Snack), extra, catatan, jumlah ≤ stok, total ter-update (sudah termasuk diskon). |
| C-21 | Keranjang menyesuaikan otomatis saat menu/stok berubah, dan pelanggan diberi tahu lewat toast. |
| C-22 | Navigasi bawah di layar ≤ 980px (Beranda, Menu, Promo, Pesanan, Akun) dengan badge pesanan aktif. |
| C-30 | Halaman Promo: semua menu diskon aktif + voucher aktif. |
| C-40 | Checkout: mode & data, ringkasan, catatan, voucher, 4 metode bayar, rincian total. |
| C-41 | Validasi: toko buka; dine-in → meja 1..jumlah meja; takeaway → nama, WhatsApp Indonesia, jam ambil ≥ sekarang + jeda minimal dan dalam jam buka. |
| C-42 | QRIS/Dompet Digital: tampilkan gambar QRIS Warjo + langkah bayar → "Saya Sudah Bayar" (status bayar: *Menunggu verifikasi*). Tunai/Debit: "Kirim Pesanan" (status bayar: *Belum bayar*). |
| C-43 | Sebelum kirim, kalau stok berubah, pesanan ditahan dan pelanggan diminta cek keranjang lagi. |
| C-44 | Sukses: nomor `WJ-MMDD-NNN`, mode/meja atau jam ambil, total, estimasi dinamis, info pembayaran. |
| C-50 | Lacak: 5 tahap (dine-in tahap 4 = "Siap diantar"), status bayar, diperbarui tiap 4 detik. |
| C-51 | Pesanan dibatalkan kasir → tampil jelas + arahan pengembalian dana. Pesanan dihapus → "tidak ditemukan", bukan macet di "diterima". |
| C-52 | Riwayat pesanan (khusus member, 50 terakhir dari server) dengan status terbaru, tombol Lacak & Pesan Lagi. Pesanan aktif di perangkat tetap tampil untuk tamu di halaman Pesanan. |
| C-60 | **Tamu (default):** scan QR / buka katalog langsung bisa pesan, bayar, dan lacak tanpa daftar. Tidak ada pop-up login. |
| C-61 | **Fitur khusus member** (terkunci 🔒 untuk tamu, diarahkan ke Daftar/Masuk): Favorit, Riwayat & Pesan Lagi, profil tersimpan (nama & WA terisi otomatis), Poin Hadiah (segera hadir). Promo & Voucher dan Ganti mode/meja tetap terbuka untuk tamu. |
| C-62 | Daftar: nama, WhatsApp, email, password (min. 6). Masuk: email + password. Keluar: pesanan akun disembunyikan dari perangkat. |
| C-63 | Saat daftar/masuk, pesanan tamu di perangkat itu dan menu yang baru ditekan ❤ otomatis masuk ke akun. Halaman sukses tamu menampilkan ajakan daftar (tidak memaksa). |
| C-64 | Admin melihat label **Member** / **Tamu** di tiap kartu pesanan. |
| C-65 | **Lupa password** (link di halaman Masuk). Mode Supabase: email berisi link reset → halaman "Buat Password Baru" → langsung masuk. Link kedaluwarsa/terpakai → diarahkan minta link baru. Pesan sukses sama untuk email terdaftar maupun tidak (tidak membocorkan email mana yang terdaftar). Mode lokal (demo, tanpa server email): verifikasi email + nomor WA terdaftar lalu buat password baru. |
| C-66 | Member bisa **Ganti Password** dari menu Akun (password baru + ulangi, min. 6 karakter). |
| C-70 | **Tentang Kami**: cerita, visi, misi, nilai, info kunjungan. |
| C-71 | **Kontak Kami**: form (nama, WA/email, pesan; tervalidasi) → masuk ke admin; info usaha (alamat, telepon + WA, email, Instagram, jam buka); **peta Google Maps** bila lokasi diisi. |
| C-72 | **FAQ**: dikelompokkan per topik, accordion, pencarian langsung (semua kata harus cocok), tautan ke Kontak bila tak ketemu. |
| C-73 | **Syarat & Ketentuan** dan **Kebijakan Privasi** (template, tanggal pembaruan; mengacu UU PDP No. 27/2022). |
| C-74 | **Testimoni**: rata-rata + sebaran rating 1–5, daftar ulasan yang tampil. Hanya member yang menulis (rating, menu opsional, teks 5–500). Ulasan disembunyikan admin tidak tampil. |
| C-75 | **Lacak pesanan dengan nomor pesanan** + nomor WA (atau nomor meja untuk makan di tempat). Hasil tanpa nomor WA & token. Tombol perbarui status. |
| C-76 | **Footer** di semua halaman: logo, tagline, kontak usaha, tautan Pesan & Informasi. |
| C-77 | Tombol kategori mengikuti urutan, ikon, dan gambar dari admin → Kategori. Logo & favicon mengikuti pengaturan. |
| C-78 | Member: **preferensi notifikasi** (kabar status via WA, info promo via WA; opt-in) dan tombol **Hapus** di Favorit. |
| C-79 | Kunjungan katalog dihitung sekali per sesi per hari (tanpa identitas) untuk statistik admin. |

### 5.2 Admin

| ID | Kebutuhan |
|---|---|
| A-01 | Login: mode Supabase → email+password + harus terdaftar di tabel `admins`; mode lokal → PIN (dibuat saat pertama, disimpan sebagai hash SHA-256, bisa diganti). |
| A-02 | **RBAC**: peran Pemilik, Kasir, Dapur (matriks di README). Tab & tombol mengikuti peran; dicek ulang di server (RLS, `has_role()`, trigger `orders_guard` & `menu_guard`). Minimal satu Pemilik; tidak bisa menghapus/menurunkan diri sendiri. |
| A-03 | **Pengguna**: Pemilik menambah/mengubah/menghapus pengguna & peran (lokal: nama + PIN unik; Supabase: email akun Auth). **Akun saya**: ganti PIN/password sendiri. |
| A-10 | Statistik: pesanan hari ini, pendapatan hari ini (**hanya lunas**), belum selesai, belum lunas (jumlah & nominal). |
| A-11 | Filter: Aktif, Belum lunas, Selesai, Dibatalkan, Semua. |
| A-12 | Kartu pesanan: nomor, status, mode/meja/jam ambil, nama, WA, waktu, status & metode bayar, catatan, item + pilihan, diskon/voucher, biaya layanan, total. |
| A-13 | Aksi: maju/mundur status, Tandai lunas / Batal lunas, **Batalkan** (stok dikembalikan), Hapus (hanya pesanan selesai/dibatalkan), WhatsApp (pesan otomatis sesuai status). |
| A-14 | Pesanan baru: muncul realtime, kartu disorot, bunyi (bisa dinyalakan/dimatikan), judul tab menampilkan jumlah pesanan baru. |
| A-20 | Menu: cari, filter kategori, stok cepat, tampil/sembunyi, tambah/ubah/hapus, **Muat menu awal**. |
| A-15 | Peringatan stok menipis (≤ 5) & habis di tab Pesanan dan Menu. |
| A-21 | Form menu: nama, kategori, label, harga, stok, diskon % + tanggal berakhir, foto (URL/unggah → diperkecil 640px), deskripsi, kata kunci, extra, tampil. |
| A-22 | **Kategori**: tambah/ubah/hapus, urutan, ikon atau gambar (diperkecil 160px), tanda level pedas (dipakai juga oleh server). Hapus kategori yang masih dipakai → pindahkan menunya dulu. Kategori tak terdaftar bisa diadopsi. |
| A-30 | Laporan: periode hari ini/7/30 hari/semua; pendapatan lunas, jumlah pesanan, rata-rata, belum lunas, dibatalkan, dine-in vs takeaway; menu terlaris; per metode bayar; per hari; ekspor CSV. |
| A-31 | **Grafik tren pendapatan** (kolom per jam untuk hari ini, per hari untuk periode lain; tooltip, label puncak, tabel padanan). Pengunjung katalog & konversi. |
| A-32 | **Keuangan** (Pemilik): pengeluaran per kategori (CRUD), laporan **laba/rugi** (penjualan kotor, diskon, biaya layanan, pendapatan bersih, beban per kategori, laba bersih, margin), **buku besar kas otomatis** (pesanan lunas → kas masuk sesuai metode bayar; pengeluaran → kas keluar; saldo berjalan), grafik pendapatan vs pengeluaran, ekspor CSV. |
| A-33 | **Pelanggan & CRM**: gabungan member, pelanggan tamu (dari WA), dan prospek manual; segmentasi otomatis (VIP ≥ Rp500rb atau ≥ 10 pesanan; Langganan ≥ 3; Baru; Pasif > 30 hari; Prospek 0 pesanan); detail dengan riwayat pesanan & **riwayat interaksi** (catatan, pesan kontak, ulasan); label; filter opt-in promo + salin nomor WA; ekspor CSV; hapus akun member (Pemilik). |
| A-34 | **Pesan masuk** (form Kontak): status baru/dibalas/selesai, balas via WA/email, simpan ke CRM, badge jumlah baru. **Moderasi ulasan**: tampilkan/sembunyikan/hapus. |
| A-40 | QR Meja: QR untuk semua meja dari alamat katalog, peringatan kalau alamat masih lokal, siap cetak (3 per baris). |
| A-50 | Pengaturan: **info usaha** (nama, tagline, alamat, telepon, email, Instagram, lokasi peta), **logo & favicon**, jam buka (24 jam / jam tertentu, termasuk lewat tengah malam), jumlah meja, biaya layanan, estimasi dasar & per antrean, jeda minimal ambil, voucher, gambar QRIS. |

## 6. Aturan bisnis

Semua bisa diubah di admin → Pengaturan, kecuali diskon yang diatur per menu.

| Aturan | Bawaan |
|---|---|
| Biaya layanan | Rp2.000 / pesanan |
| Jumlah meja | 14 |
| Jam buka | 24 jam |
| Estimasi | 10 + 2 × pesanan aktif (menit) |
| Jeda minimal ambil | 15 menit |
| Voucher | WARJO5 = Rp5.000 |
| Diskon | Per menu; bawaan Nasi Goreng 30% s.d. 31-12-2026 |

```
Subtotal     = Σ (harga + extra) × qty
Diskon menu  = Σ round(harga × diskon%) × qty        (extra tidak didiskon)
Voucher      = min(potongan, Subtotal − Diskon menu)
Total        = max(0, Subtotal − Diskon menu − Voucher) + Biaya layanan
```

Status pesanan: `-1` Dibatalkan · `0` Diterima · `1` Diproses · `2` Dibuat · `3` Siap · `4` Selesai.
Status bayar: `unpaid` Belum bayar · `claimed` Menunggu verifikasi · `paid` Lunas.

## 7. Arsitektur & data

```
index.html ─┐                          ┌─ LocalStore  → localStorage
admin.html ─┼─ js/shared.js ─ js/store.js ─┤
            │  (aturan bisnis)          └─ SupabaseStore → Postgres + Realtime + Auth
            └─ js/app.js (+ content.js) / js/admin.js + admin-erp.js
                                         (place_order, get_order, cancel_order, track_order, admin_*)
```

**Tabel Supabase:** `settings` (1 baris JSON, termasuk kategori & info usaha), `menu_items`, `orders` (+ `paid_at`), `order_counters` (nomor urut harian), `admins` (+ `name`, `role`), `customers` (+ `prefs`), `expenses`, `crm_contacts`, `contact_messages`, `reviews`, `page_visits`.

**Keamanan (RLS):**
- Pelanggan (anon) hanya bisa membaca menu aktif & pengaturan.
- Pelanggan membuat pesanan lewat `place_order`, yang menghitung ulang harga/diskon/voucher, mengunci & mengurangi stok, dan membuat nomor urut.
- Pelanggan membaca pesanannya sendiri lewat `get_order(nomor, token)`.
- Hak admin per peran: pengaturan, tambah/hapus menu, hapus pesanan, keuangan, dan pengguna hanya Pemilik; Kasir & Dapur hanya boleh mengubah stok/tampil menu (`menu_guard`); Dapur tidak bisa mengubah status bayar (`orders_guard`). `cancel_order` (Pemilik/Kasir) mengembalikan stok.
- Siapa pun bisa mengirim pesan kontak (status selalu `baru`); hanya member yang bisa menulis ulasan atas namanya sendiri (nama diisi server). `track_order` mencocokkan nomor pesanan + WA/meja dan tidak mengembalikan token atau nomor WA.

**Menu item:** `id, name, category, price, image, badge, description, tags[], stock, active, discountPercent, discountUntil, extras[{label, price}], sort`

**Pesanan:** `orderNumber, accessToken, mode, tableNumber, customer, whatsapp, pickupTime, payment, paymentStatus, note, items[{id, name, qty, spicy, note, extras[], price, disc}], subtotal, discount, voucher, fee, total, estimateMinutes, status, createdAt`

## 8. Kebutuhan non-fungsional

| Area | Ketentuan |
|---|---|
| Platform | HTML/CSS/JS murni, tanpa build; hosting statis |
| Responsif | Mobile-first; navigasi bawah ≤ 980px; tidak ada scroll horizontal di 375px |
| Aksesibilitas | Tombol untuk semua aksi (foto menu = tombol), `aria-pressed` pada filter, `aria-current` pada navigasi & langkah status, fokus pindah ke modal & dijaga di dalamnya, Escape menutup, skip link, menghormati `prefers-reduced-motion` |
| Keamanan | Escape semua teks dinamis; harga dihitung server (Supabase); RLS; tidak ada rahasia di kode klien |
| Performa | Gambar dikompres: total `img/` ±1 MB (sebelumnya 2,4 MB + 7 gambar dari domain luar); `loading="lazy"` |
| Ketahanan | Error penyimpanan/jaringan ditampilkan sebagai pesan; migrasi otomatis data versi lama |

## 9. Hasil audit: status perbaikan

| Temuan audit | Status |
|---|---|
| Pesanan dari HP tidak sampai ke admin | ✅ Mode Supabase (realtime) |
| Login admin bisa dilewati, PIN tertulis di kode | ✅ Supabase Auth + tabel admins; mode lokal: PIN di-hash & dibuat pengguna |
| Pembayaran palsu | ✅ QRIS asli Warjo + verifikasi kasir (status bayar). Gateway otomatis: lihat README |
| Navigasi hilang di HP | ✅ Navigasi bawah |
| Badge promo tanpa diskon | ✅ Diskon per menu; badge hanya kalau berlaku |
| Pesanan dihapus → pelanggan macet; stok tidak kembali | ✅ Batalkan (stok kembali) + status "tidak ditemukan" |
| Hapus semua menu → menu awal muncul lagi | ✅ Menu kosong dihormati |
| `MENU_VERSION` menghapus perubahan admin | ✅ Dihapus; ada migrasi + tombol "Muat menu awal" |
| Pendapatan termasuk yang belum bayar | ✅ Hanya lunas |
| Modal mode muncul tiap refresh | ✅ Diingat |
| Jam ambil tidak divalidasi | ✅ Divalidasi (jeda minimal & jam buka) |
| Jumlah berkurang diam-diam | ✅ Pelanggan diberi tahu sebelum kirim |
| Harga kartu promo tidak menampilkan diskon | ✅ Harga coret |
| Nomor pesanan acak 4 digit | ✅ `WJ-MMDD-NNN` urut harian |
| Gambar berat & dari domain luar | ✅ Dikompres, disimpan lokal, nama file rapi |
| CSS sisa desain lama | ✅ Dibersihkan |
| Hal yang di-hardcode (promo, voucher, biaya, meja, 24/7) | ✅ Diatur di admin |
| Aksesibilitas | ✅ Lihat bagian 8 |
| Kode duplikat, file 1.500 baris | ✅ Dipecah jadi modul + `shared.js` |
| Tanpa README / git | ✅ README + git |

### 9.1 Tindak lanjut laporan penilaian dosen (v3.0)

| Catatan di laporan | Status |
|---|---|
| Situs yang dinilai masih versi lama (Firebase), `admin.html` 404 | ⚠️ Perlu deploy ulang versi ini (lihat README → Hosting) |
| Belum ada pembagian peran admin (RBAC) | ✅ Pemilik / Kasir / Dapur + kelola pengguna (A-02, A-03) |
| Belum ada laporan keuangan (pengeluaran, laba/rugi, buku besar) | ✅ Tab Keuangan (A-32) |
| Laporan tanpa grafik tren | ✅ Grafik tren pendapatan + pendapatan vs pengeluaran (A-31, A-32) |
| Belum ada manajemen pelanggan / CRM | ✅ Segmentasi, riwayat pesanan & interaksi, pesan masuk (A-33, A-34) |
| Tidak ada Tentang Kami, Kontak (form + peta), FAQ, S&K, Kebijakan Privasi | ✅ C-70 s.d. C-73 |
| Tidak ada testimoni / ulasan | ✅ Testimoni member + moderasi admin (C-74, A-34) |
| Footer & lacak pesanan dengan nomor | ✅ C-75, C-76 |
| Kategori tidak bisa dikelola | ✅ Tab Kategori dengan gambar (A-22, C-77) |
| Wishlist tanpa tombol hapus, preferensi notifikasi, peringatan stok, logo dari pengaturan | ✅ C-78, A-15, A-50 |
| Blog/artikel, retur (RMA), ongkir & COD, stok bahan baku | ⏸️ Belum: perlu dibahas apakah relevan untuk warung makan dine-in/takeaway (lihat bagian 11) |

## 10. Roadmap berikutnya

1. Uji coba mode Supabase di warung (1–2 minggu), ukur indikator di bagian 3.
2. Payment gateway QRIS dinamis (Midtrans/Xendit) via Supabase Edge Function + webhook.
3. Notifikasi WhatsApp otomatis lewat WhatsApp Business API (sekarang: tombol WA manual).
4. Layar dapur (Kitchen Display) terpisah dari kasir.
5. Poin Hadiah untuk member; opsi masuk dengan OTP WhatsApp (butuh penyedia SMS/WA berbayar).
6. PWA (bisa di-"install" & offline untuk katalog).
7. Stok bahan baku & HPP per menu (resep → bahan), supaya laba per menu bisa dihitung.
8. Kirim info promo massal dari CRM lewat WhatsApp Business API (sekarang: salin nomor WA yang opt-in).

## 11. Pertanyaan terbuka

1. Jam buka Warjo yang sebenarnya? (Bawaan masih 24 jam, seperti klaim lama di Beranda.)
2. Apakah biaya layanan berlaku juga untuk bawa pulang?
3. Dine-in default bayar sebelum atau sesudah makan?
4. Perlukah pesanan bawa pulang untuk besok (pre-order)?
5. Siapa saja yang boleh membatalkan pesanan, dan perlukah alasan pembatalan?
6. Akun merchant QRIS atas nama siapa (untuk gambar QRIS statis / gateway)?
7. Apakah blog/artikel, retur (RMA), dan ongkir/COD memang diharapkan untuk warung dine-in/takeaway, atau cukup dijelaskan sebagai di luar lingkup?
8. Isi resmi Syarat & Ketentuan dan Kebijakan Privasi (sekarang template di `js/content.js`).
