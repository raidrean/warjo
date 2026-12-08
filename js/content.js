/* =====================================================================
   content.js: isi halaman informasi (Tentang Kami, FAQ, Syarat &
   Ketentuan, Kebijakan Privasi). Ubah teks di sini lalu deploy ulang.
   Nama usaha, alamat, telepon, email, Instagram, dan peta diambil dari
   admin → Pengaturan → Info usaha, jadi tidak perlu ditulis di sini.
   Teks S&K dan Privasi adalah TEMPLATE: sesuaikan dengan praktik nyata
   usaha kamu sebelum dipakai resmi.
   ===================================================================== */
window.WarjoContent = {
  updated: "6 Desember 2026",

  about: {
    story: [
      "Warjo berawal dari warung kopi kecil tempat mahasiswa, pekerja, dan warga sekitar mampir untuk makan murah, ngopi, dan ngobrol sampai larut. Karena pelanggan datang di jam berapa saja, kami memilih buka 24 jam.",
      "Seiring ramainya pengunjung, antrean di kasir makin panjang. PesanWarjo kami buat supaya pelanggan cukup scan QR di meja, pilih menu, bayar, lalu memantau pesanan dari HP tanpa harus antre atau memanggil pelayan."
    ],
    visi: "Menjadi warung makan dan kopi andalan warga sekitar yang cepat, terjangkau, dan nyaman untuk siapa saja di jam berapa pun.",
    misi: [
      "Menyajikan menu rumahan yang enak dengan harga ramah kantong.",
      "Memberi pelayanan cepat lewat pemesanan digital dari meja maupun untuk dibawa pulang.",
      "Menjaga kebersihan dapur, kesegaran bahan, dan kejujuran harga.",
      "Mendengarkan masukan pelanggan dan terus memperbaiki menu serta layanan."
    ],
    nilai: [
      { icon: "⚡", title: "Cepat", text: "Pesan dari meja, pesanan langsung masuk dapur." },
      { icon: "💸", title: "Terjangkau", text: "Harga jujur, tanpa biaya tersembunyi." },
      { icon: "🧼", title: "Bersih", text: "Bahan segar dan dapur yang dijaga setiap hari." },
      { icon: "🤝", title: "Ramah", text: "Tempat nongkrong yang nyaman untuk semua." }
    ]
  },

  faq: [
    { cat: "Pemesanan", q: "Apakah saya harus daftar akun untuk memesan?", a: "Tidak. Scan QR di meja atau buka katalog, pilih menu, lalu pesan sebagai tamu. Akun member hanya dibutuhkan untuk fitur tambahan seperti Favorit, Riwayat Pesanan, dan menulis testimoni." },
    { cat: "Pemesanan", q: "Bagaimana cara memesan dari meja?", a: "Scan QR yang ada di meja. Nomor meja terisi otomatis. Pilih menu, masukkan ke keranjang, lalu tekan Checkout. Pesanan akan diantar ke meja kamu." },
    { cat: "Pemesanan", q: "Bisa pesan untuk dibawa pulang?", a: "Bisa. Pilih mode Bawa Pulang, isi nama, nomor WhatsApp, dan jam ambil. Ambil pesanan di kasir sesuai jam yang kamu pilih." },
    { cat: "Pemesanan", q: "Bisa minta level pedas atau catatan khusus?", a: "Bisa. Untuk menu makanan, mie, dan snack ada pilihan level pedas. Setiap menu juga punya kolom catatan, misalnya \"tanpa bawang\"." },
    { cat: "Pembayaran", q: "Metode pembayaran apa saja yang tersedia?", a: "QRIS (semua e-wallet dan mobile banking), tunai di kasir, dan kartu debit di kasir." },
    { cat: "Pembayaran", q: "Saya sudah bayar QRIS, kenapa statusnya belum lunas?", a: "Setelah membayar, tekan \"Saya sudah bayar\". Kasir akan mengecek mutasi lalu menandai pesanan Lunas. Biasanya hanya beberapa menit." },
    { cat: "Pembayaran", q: "Apakah ada biaya tambahan?", a: "Jika ada biaya layanan, jumlahnya selalu ditampilkan di keranjang sebelum kamu memesan. Tidak ada biaya tersembunyi." },
    { cat: "Pesanan", q: "Bagaimana cara melacak pesanan?", a: "Status pesanan tampil otomatis di menu Pesanan pada perangkat yang dipakai memesan. Dari perangkat lain, buka halaman Lacak Pesanan lalu masukkan nomor pesanan dan nomor WhatsApp (atau nomor meja untuk makan di tempat)." },
    { cat: "Pesanan", q: "Bisa membatalkan pesanan?", a: "Pesanan yang sudah masuk dapur tidak bisa dibatalkan dari aplikasi. Segera hubungi kasir. Jika sudah membayar dan pesanan dibatalkan, dana akan dikembalikan oleh kasir." },
    { cat: "Pesanan", q: "Menu yang saya mau tertulis Habis, kapan tersedia lagi?", a: "Stok diperbarui oleh dapur secara langsung. Coba cek lagi nanti atau tanyakan ke kasir." },
    { cat: "Akun", q: "Apa keuntungan jadi member?", a: "Menu favorit tersimpan, riwayat pesanan tercatat dengan tombol Pesan Lagi, nama dan WhatsApp terisi otomatis saat checkout, dan kamu bisa menulis testimoni." },
    { cat: "Akun", q: "Saya lupa password, bagaimana?", a: "Di halaman Masuk, tekan \"Lupa password?\" lalu ikuti langkahnya." },
    { cat: "Akun", q: "Bagaimana cara berhenti menerima info promo?", a: "Buka Akun, lalu matikan pilihan \"Info promo via WhatsApp\" di bagian Notifikasi." }
  ],

  terms: [
    { h: "1. Ketentuan umum", p: ["Dengan memakai PesanWarjo, kamu setuju dengan syarat dan ketentuan ini. Layanan ini disediakan oleh pengelola Warjo untuk memesan makanan dan minuman di Warjo, baik makan di tempat maupun dibawa pulang."] },
    { h: "2. Pemesanan", p: ["Pesanan dianggap sah setelah mendapat nomor pesanan. Pastikan menu, jumlah, mode pemesanan, nomor meja atau jam ambil, dan nomor WhatsApp sudah benar sebelum memesan.", "Ketersediaan menu mengikuti stok. Jika menu ternyata habis setelah pesanan masuk, kasir akan menghubungi kamu untuk mengganti menu atau membatalkan item tersebut."] },
    { h: "3. Harga dan pembayaran", p: ["Harga yang berlaku adalah harga yang tampil saat pesanan dibuat, termasuk diskon, voucher, dan biaya layanan yang tercantum di keranjang.", "Pembayaran QRIS dinyatakan lunas setelah dikonfirmasi kasir. Pembayaran tunai dan debit dilakukan di kasir."] },
    { h: "4. Pembatalan dan pengembalian dana", p: ["Pesanan yang sudah diproses dapur tidak dapat dibatalkan melalui aplikasi. Pembatalan oleh Warjo (misalnya karena stok habis) yang sudah dibayar akan dikembalikan sesuai metode pembayaran atau tunai di kasir."] },
    { h: "5. Akun member", p: ["Kamu bertanggung jawab menjaga kerahasiaan password akunmu. Satu akun untuk satu orang. Warjo berhak menonaktifkan akun yang dipakai untuk penyalahgunaan, termasuk pesanan palsu."] },
    { h: "6. Ulasan dan testimoni", p: ["Ulasan harus jujur dan sopan. Warjo dapat menyembunyikan ulasan yang mengandung SARA, kata kasar, promosi pihak lain, atau informasi pribadi orang lain."] },
    { h: "7. Perubahan ketentuan", p: ["Ketentuan ini dapat diperbarui sewaktu-waktu. Tanggal pembaruan terakhir tercantum di bagian atas halaman ini."] }
  ],

  privacy: [
    { h: "Data yang kami kumpulkan", p: ["Saat memesan: nama, nomor WhatsApp (untuk bawa pulang atau jika kamu isi), nomor meja, isi pesanan, dan metode pembayaran.", "Saat menjadi member: email, nama, nomor WhatsApp, menu favorit, dan pilihan notifikasi. Password disimpan dalam bentuk terenkripsi dan tidak bisa dilihat oleh pengelola.", "Saat mengirim pesan di halaman Kontak: nama, kontak, dan isi pesan.", "Statistik kunjungan dihitung sebagai jumlah per hari tanpa menyimpan identitas pengunjung."] },
    { h: "Cara kami memakai data", p: ["Untuk memproses dan mengantar pesanan, menghubungi kamu terkait pesanan, menampilkan riwayat pesanan, membalas pesan, dan menyusun laporan penjualan internal.", "Info promo hanya dikirim ke member yang menyalakan pilihan \"Info promo via WhatsApp\"."] },
    { h: "Penyimpanan dan keamanan", p: ["Data disimpan di layanan basis data dengan akses terbatas sesuai peran (pemilik, kasir, dapur). Perangkatmu juga menyimpan keranjang dan nomor pesanan terakhir agar bisa dilacak."] },
    { h: "Berbagi data", p: ["Kami tidak menjual data pelanggan. Data hanya dibagikan bila diwajibkan oleh hukum."] },
    { h: "Hak kamu", p: ["Kamu bisa melihat dan mengubah profil di halaman Akun, mematikan info promo, atau meminta penghapusan akun lewat halaman Kontak. Kebijakan ini disusun dengan mengacu pada UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi."] }
  ]
};
