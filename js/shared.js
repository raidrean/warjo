/* =====================================================================
   shared.js: aturan & helper yang dipakai halaman pelanggan DAN admin.
   Ubah aturan bisnis di sini (atau lewat menu Pengaturan di admin),
   jangan di dua tempat.
   ===================================================================== */
(function (W) {
  "use strict";

  const STATUS_LABELS = ["Pesanan diterima", "Sedang diproses", "Sedang dibuat", "Siap diambil", "Selesai"];
  const CANCELLED = -1;
  const DONE = 4;
  const PAYMENT_METHODS = ["QRIS", "Tunai", "Dompet Digital", "Kartu Debit"];
  const PAYMENT_LABELS = { unpaid: "Belum bayar", claimed: "Menunggu verifikasi", paid: "Lunas" };
  const SPICY_LEVELS = ["Tidak Pedas", "Sedang", "Pedas", "Sangat Pedas"];
  const SPICY_CATEGORIES = ["Makanan", "Mie", "Snack"];

  /** Pengaturan bawaan. Di mode Supabase nilai ini disalin ke tabel `settings` (lihat supabase/schema.sql). */
  const DEFAULT_SETTINGS = {
    serviceFee: 2000,
    tableCount: 14,
    open24h: true,
    openTime: "10:00",
    closeTime: "22:00",
    estimateBase: 10,
    estimatePerOrder: 2,
    minPickupMinutes: 15,
    vouchers: { WARJO5: { flat: 5000, label: "Potongan Rp5.000", active: true } },
    qrisImage: "",
    // kategori menu (urutan = urutan di katalog). spicy: tampilkan pilihan level pedas
    categories: [
      { name: "Makanan", icon: "🍛", image: "", spicy: true },
      { name: "Mie", icon: "🍜", image: "", spicy: true },
      { name: "Snack", icon: "🍟", image: "", spicy: true },
      { name: "Minuman", icon: "🥤", image: "", spicy: false },
      { name: "Dessert", icon: "🍨", image: "", spicy: false }
    ],
    // info usaha untuk halaman Kontak, Tentang Kami & footer (diisi di admin → Pengaturan)
    business: { name: "Warjo", tagline: "Warung kopi & makan, buka 24 jam", address: "", phone: "", email: "", instagram: "", mapsQuery: "" },
    logo: ""
  };

  /* ---------- peran admin (RBAC). Versi server: fungsi admin_role() & has_role() di schema.sql ---------- */
  const ROLES = {
    owner: { label: "Pemilik", desc: "Semua fitur, termasuk keuangan, pengaturan, kategori, dan kelola pengguna admin." },
    kasir: { label: "Kasir", desc: "Pesanan (termasuk tandai lunas & batalkan), stok menu, laporan penjualan, pelanggan & CRM, QR meja." },
    dapur: { label: "Dapur", desc: "Melihat pesanan & mengubah status masak, mengubah stok menu. Tidak bisa menandai lunas atau membatalkan." }
  };
  /** Hak akses per peran. Dicek di tampilan; di mode Supabase juga dicek di database (RLS + trigger). */
  const PERMS = {
    owner: ["orders", "orders.pay", "orders.cancel", "orders.delete", "menu", "menu.edit", "categories", "reports", "finance", "customers", "customers.delete", "qr", "settings", "users"],
    kasir: ["orders", "orders.pay", "orders.cancel", "menu", "reports", "customers", "qr"],
    dapur: ["orders", "menu"]
  };
  const can = (role, perm) => !!(PERMS[role] && PERMS[role].includes(perm));

  const isActiveStatus = (s) => s >= 0 && s < DONE;
  const isDigital = (method) => method === "QRIS" || method === "Dompet Digital";

  function statusLabel(order, step = order.status) {
    if (step === CANCELLED) return "Dibatalkan";
    if (order.mode === "dinein" && step === 3) return "Siap diantar";
    return STATUS_LABELS[step] || STATUS_LABELS[0];
  }

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const formatCurrency = (v) => `Rp${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Math.round(v || 0))},-`;
  const pad = (n, w = 2) => String(n).padStart(w, "0");

  function mergeSettings(raw) {
    const s = { ...DEFAULT_SETTINGS, ...(raw || {}) };
    s.vouchers = raw && raw.vouchers && typeof raw.vouchers === "object" ? raw.vouchers : DEFAULT_SETTINGS.vouchers;
    ["serviceFee", "tableCount", "estimateBase", "estimatePerOrder", "minPickupMinutes"].forEach((k) => {
      s[k] = Math.max(0, Math.round(Number(s[k]) || 0));
    });
    s.tableCount = Math.max(1, s.tableCount);
    s.open24h = s.open24h !== false;
    s.categories = (Array.isArray(s.categories) && s.categories.length ? s.categories : DEFAULT_SETTINGS.categories)
      .filter((c) => c && String(c.name || "").trim())
      .map((c) => ({ name: String(c.name).trim().slice(0, 30), icon: String(c.icon || "").slice(0, 8), image: String(c.image || ""), spicy: !!c.spicy }));
    s.business = { ...DEFAULT_SETTINGS.business, ...(raw && raw.business && typeof raw.business === "object" ? raw.business : {}) };
    s.logo = String(s.logo || "");
    return s;
  }
  /** Kategori ini punya pilihan level pedas? (sama dengan bagian 'spicy' di place_order) */
  function isSpicyCategory(s, cat) {
    const c = (s && Array.isArray(s.categories) ? s.categories : DEFAULT_SETTINGS.categories).find((x) => x.name === cat);
    return c ? !!c.spicy : SPICY_CATEGORIES.includes(cat);
  }

  /* ---------- segmentasi pelanggan (CRM) ---------- */
  const SEGMENTS = {
    vip: { label: "VIP", desc: "Belanja ≥ Rp500.000 atau ≥ 10 pesanan" },
    langganan: { label: "Langganan", desc: "3–9 pesanan dan masih aktif 30 hari terakhir" },
    baru: { label: "Baru", desc: "1–2 pesanan dan masih aktif 30 hari terakhir" },
    pasif: { label: "Pasif", desc: "Sudah lebih dari 30 hari tidak memesan" },
    prospek: { label: "Prospek", desc: "Belum pernah memesan (kontak baru / baru daftar)" }
  };
  /** stats: { orders, spent, last (ms) } */
  function segmentOf(stats, now = Date.now()) {
    if (!stats.orders) return "prospek";
    if (stats.spent >= 500000 || stats.orders >= 10) return "vip";
    if (now - stats.last > 30 * 864e5) return "pasif";
    return stats.orders >= 3 ? "langganan" : "baru";
  }

  /* ---------- jam buka ---------- */
  const toMinutes = (hhmm) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const minutesToHHMM = (min) => `${pad(Math.floor((min % 1440) / 60))}:${pad(min % 60)}`;
  const minuteOfDay = (d = new Date()) => d.getHours() * 60 + d.getMinutes();

  /** Logika yang sama ada di fungsi SQL `warjo_is_open`. Mendukung jam tutup lewat tengah malam. */
  function isOpenMinute(s, minute) {
    if (s.open24h) return true;
    const o = toMinutes(s.openTime), c = toMinutes(s.closeTime);
    if (o == null || c == null || o === c) return true;
    return o < c ? minute >= o && minute < c : minute >= o || minute < c;
  }
  const hoursText = (s) => (s.open24h ? "24 Jam" : `${s.openTime.replace(":", ".")}–${s.closeTime.replace(":", ".")}`);
  const hoursLabel = (s) => (s.open24h ? "Buka 24 jam" : `Buka ${hoursText(s)}`);

  /* ---------- diskon & harga ---------- */
  const extrasOf = (item) => (item && Array.isArray(item.extras) ? item.extras : []);

  function discountActive(item, now = new Date()) {
    const pct = Number(item && item.discountPercent) || 0;
    if (pct <= 0) return false;
    if (!item.discountUntil) return true;
    const end = new Date(`${item.discountUntil}T23:59:59`);
    return !isNaN(end) && now <= end;
  }
  const discountCut = (item, now) => (discountActive(item, now) ? Math.round((item.price * item.discountPercent) / 100) : 0);

  function findVoucher(settings, code) {
    const key = String(code || "").trim().toUpperCase();
    const v = key && settings.vouchers ? settings.vouchers[key] : null;
    return v && v.active !== false && Number(v.flat) > 0 ? { code: key, flat: Number(v.flat), label: v.label || "" } : null;
  }

  /**
   * Hitung harga keranjang. Rumus yang sama dipakai fungsi SQL `place_order`,
   * jadi angka yang dilihat pelanggan = angka yang disimpan server.
   * lines: [{ itemId, quantity, extras: [label] }]
   */
  function priceLines(lines, getItem, settings, voucherCode, now = new Date()) {
    let subtotal = 0, promo = 0;
    const out = [];
    for (const l of lines) {
      const item = getItem(l.itemId);
      if (!item) continue;
      const extrasSum = (l.extras || []).reduce((s, label) => s + (extrasOf(item).find((x) => x.label === label)?.price || 0), 0);
      const unit = item.price + extrasSum;
      const cut = discountCut(item, now);
      subtotal += unit * l.quantity;
      promo += cut * l.quantity;
      out.push({ ...l, item, unit, cut });
    }
    const v = findVoucher(settings, voucherCode);
    const voucher = v ? Math.max(0, Math.min(v.flat, subtotal - promo)) : 0;
    const fee = out.length ? settings.serviceFee : 0;
    return { lines: out, subtotal, promo, voucher, voucherCode: v ? v.code : "", fee, total: Math.max(0, subtotal - promo - voucher) + fee };
  }

  /* ---------- validasi pesanan (dipakai UI dan mode lokal; versi SQL di place_order) ---------- */
  const cleanWhatsapp = (s) => String(s || "").replace(/[\s-]/g, "");
  const validWhatsapp = (s) => /^(\+62|62|0)8\d{7,12}$/.test(cleanWhatsapp(s));
  /** 0812… → 62812… untuk link wa.me */
  function waNumber(s) {
    const d = cleanWhatsapp(s).replace(/^\+/, "");
    return d.startsWith("0") ? "62" + d.slice(1) : d;
  }

  function validateOrderInput(o, s, now = new Date()) {
    if (!o.items || !o.items.length) return "Keranjang masih kosong.";
    const nowMin = minuteOfDay(now);
    if (!isOpenMinute(s, nowMin)) return `Maaf, Warjo sedang tutup. ${hoursLabel(s)}.`;
    if (o.mode === "dinein") {
      const n = Number(o.tableNumber);
      if (!Number.isInteger(n) || n < 1 || n > s.tableCount) return "Pilih nomor meja dulu.";
    } else if (o.mode === "takeaway") {
      if (!String(o.customer || "").trim()) return "Isi nama untuk pesanan bawa pulang.";
      if (!validWhatsapp(o.whatsapp)) return "Nomor WhatsApp belum valid (contoh: 08123456789).";
      const pick = toMinutes(o.pickupTime);
      if (pick == null) return "Pilih jam pengambilan.";
      const earliest = nowMin + s.minPickupMinutes;
      if (earliest >= 1440) return "Pesanan bawa pulang untuk hari ini sudah tidak bisa. Silakan pesan besok.";
      if (pick < earliest) return `Jam ambil paling cepat ${minutesToHHMM(earliest)} (${s.minPickupMinutes} menit dari sekarang).`;
      if (!isOpenMinute(s, pick)) return `Jam ambil di luar jam buka. ${hoursLabel(s)}.`;
    } else {
      return "Pilih mode pemesanan dulu.";
    }
    if (!PAYMENT_METHODS.includes(o.payment)) return "Pilih metode pembayaran.";
    return "";
  }

  const estimateMinutes = (s, activeCount) => s.estimateBase + s.estimatePerOrder * activeCount;

  /** WJ-MMDD-NNN, nomor urut per hari */
  const orderNumber = (date, seq) => `WJ-${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(seq, 3)}`;
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  /* ---------- hash PIN (mode lokal) ---------- */
  // Pure-JS SHA-256 sebagai cadangan kalau crypto.subtle tidak ada (mis. dibuka lewat http:// di jaringan lokal).
  function sha256Fallback(str) {
    const ascii = unescape(encodeURIComponent(str));
    const rr = (v, a) => (v >>> a) | (v << (32 - a));
    const maxWord = 2 ** 32;
    const H = [], K = [], composite = {};
    for (let c = 2, n = 0; n < 64; c++) {
      if (!composite[c]) {
        for (let i = 0; i < 313; i += c) composite[i] = c;
        H[n] = (c ** 0.5 * maxWord) | 0;
        K[n++] = (c ** (1 / 3) * maxWord) | 0;
      }
    }
    let hash = H.slice(0, 8);
    let s = ascii + "\x80";
    while ((s.length % 64) - 56) s += "\x00";
    const words = [];
    for (let i = 0; i < s.length; i++) words[i >> 2] |= s.charCodeAt(i) << (((3 - i) % 4) * 8);
    const bitLen = ascii.length * 8;
    words[words.length] = (bitLen / maxWord) | 0;
    words[words.length] = bitLen;
    for (let j = 0; j < words.length; ) {
      const w = words.slice(j, (j += 16));
      const old = hash;
      hash = hash.slice(0, 8);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
        const t1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ (~e & hash[6])) + K[i] +
          (w[i] = i < 16 ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
        const t2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(t1 + t2) | 0].concat(hash);
        hash[4] = (hash[4] + t1) | 0;
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
    }
    let out = "";
    for (let i = 0; i < 8; i++) for (let j = 3; j + 1; j--) out += ((hash[i] >> (j * 8)) & 255).toString(16).padStart(2, "0");
    return out;
  }
  async function sha256(str) {
    if (W.crypto && W.crypto.subtle && W.isSecureContext) {
      const buf = await W.crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    return sha256Fallback(str);
  }

  /* ---------- gambar & berkas ---------- */
  /** Perkecil gambar unggahan supaya muat di penyimpanan. */
  function shrinkImage(file, maxSide, type, done) {
    if (!file) return;
    const img = new Image(), r = new FileReader();
    r.onload = () => (img.src = r.result);
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      const g = c.getContext("2d");
      if (type === "image/jpeg") { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }
      g.drawImage(img, 0, 0, c.width, c.height);
      done(c.toDataURL(type, 0.82));
    };
    img.onerror = () => done(null);
    r.readAsDataURL(file);
  }

  function downloadText(filename, text, mime = "text/csv;charset=utf-8") {
    const blob = new Blob(["﻿" + text], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const csvCell = (v) => {
    const s = String(v ?? "");
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const toCSV = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\n");

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[data-src="${src}"]`)) return resolve();
      const s = document.createElement("script");
      s.src = src;
      s.dataset.src = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Gagal memuat " + src));
      document.head.appendChild(s);
    });
  }

  /* ----- akun pelanggan ----- */
  const validEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || "").trim());
  /** Validasi profil (nama & WhatsApp). Mengembalikan pesan error atau "". */
  function validateProfile(p) {
    const name = String(p.name || "").trim();
    if (!name) return "Isi nama kamu.";
    if (name.length > 60) return "Nama maksimal 60 karakter.";
    if (!validWhatsapp(p.whatsapp)) return "Nomor WhatsApp belum valid (contoh: 08123456789).";
    return "";
  }
  const validatePassword = (pw) => (String(pw || "").length < 6 ? "Password minimal 6 karakter." : String(pw).length > 72 ? "Password maksimal 72 karakter." : "");
  /** Password baru + ulangi password (lupa password / ganti password). */
  function validateNewPassword(p) {
    const e = validatePassword(p.password);
    if (e) return e;
    return p.password === p.confirm ? "" : "Ulangi password belum sama.";
  }
  /** Preferensi notifikasi member. */
  const normPrefs = (p) => ({ waStatus: !p || p.waStatus !== false, promo: !!(p && p.promo) });

  /* ---------- kontak, ulasan, lacak, keuangan, CRM ---------- */
  const validContact = (s) => validEmail(s) || validWhatsapp(s);
  function validateMessage(p) {
    if (!String(p.name || "").trim()) return "Isi nama kamu.";
    if (!validContact(p.contact)) return "Isi email atau nomor WhatsApp yang valid supaya bisa kami balas.";
    const m = String(p.message || "").trim();
    if (m.length < 5) return "Pesannya terlalu pendek.";
    if (m.length > 1000) return "Pesan maksimal 1000 karakter.";
    return "";
  }
  function validateReview(p) {
    const r = Number(p.rating);
    if (!Number.isInteger(r) || r < 1 || r > 5) return "Pilih rating 1 sampai 5 bintang.";
    const t = String(p.text || "").trim();
    if (t.length < 5) return "Tulis ulasan minimal 5 karakter.";
    if (t.length > 500) return "Ulasan maksimal 500 karakter.";
    return "";
  }
  /** Lacak tanpa token: cocok kalau nomor WA sama, atau nomor meja sama (makan di tempat). Versi SQL: track_order(). */
  function trackMatches(o, verify) {
    const v = String(verify || "").trim();
    if (!v) return false;
    if (validWhatsapp(v) && o.whatsapp && waNumber(o.whatsapp) === waNumber(v)) return true;
    return o.mode === "dinein" && /^\d{1,3}$/.test(v) && Number(v) === Number(o.tableNumber);
  }
  const EXPENSE_CATEGORIES = ["Bahan baku", "Gaji karyawan", "Sewa tempat", "Listrik & air", "Gas", "Peralatan", "Pemasaran", "Lainnya"];
  function validateExpense(e) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.date || ""))) return "Isi tanggal pengeluaran.";
    if (!String(e.category || "").trim()) return "Pilih kategori pengeluaran.";
    const a = Number(e.amount);
    if (!(a > 0) || a > 1e9) return "Jumlah pengeluaran harus lebih dari 0.";
    return "";
  }
  /** Kunci kontak CRM: nomor WA (62…) kalau ada, kalau tidak email. */
  const contactKey = (c) => (validWhatsapp(c.whatsapp) ? "wa:" + waNumber(c.whatsapp) : "email:" + String(c.email || "").trim().toLowerCase());
  function validateContact(c) {
    if (!String(c.name || "").trim()) return "Isi nama pelanggan.";
    if (c.whatsapp && !validWhatsapp(c.whatsapp)) return "Nomor WhatsApp belum valid (contoh: 08123456789).";
    if (c.email && !validEmail(c.email)) return "Alamat email belum valid.";
    if (!validWhatsapp(c.whatsapp) && !validEmail(c.email)) return "Isi nomor WhatsApp atau email.";
    return "";
  }

  function validateSignUp(p) {
    const e = validateProfile(p);
    if (e) return e;
    if (!validEmail(p.email)) return "Alamat email belum valid.";
    return validatePassword(p.password);
  }

  W.Warjo = {
    STATUS_LABELS, CANCELLED, DONE, PAYMENT_METHODS, PAYMENT_LABELS, SPICY_LEVELS, SPICY_CATEGORIES, DEFAULT_SETTINGS,
    ROLES, PERMS, can, isSpicyCategory, SEGMENTS, segmentOf, normPrefs, validContact, validateMessage, validateReview, trackMatches,
    EXPENSE_CATEGORIES, validateExpense, contactKey, validateContact,
    isActiveStatus, isDigital, statusLabel, esc, uid, formatCurrency, pad, mergeSettings,
    toMinutes, minutesToHHMM, minuteOfDay, isOpenMinute, hoursText, hoursLabel,
    extrasOf, discountActive, discountCut, findVoucher, priceLines,
    cleanWhatsapp, validWhatsapp, waNumber, validEmail, validateProfile, validatePassword, validateNewPassword, validateSignUp, validateOrderInput, estimateMinutes, orderNumber, dayKey,
    sha256, sha256Fallback, shrinkImage, downloadText, toCSV, loadScript
  };
})(window);
