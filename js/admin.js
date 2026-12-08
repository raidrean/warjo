/* =====================================================================
   admin.js: panel admin (admin.html)
   Tab: Pesanan · Menu · Kategori · Laporan · QR Meja · Pengguna · Pengaturan
   (Keuangan & Pelanggan/CRM ada di admin-erp.js)
   Tab yang tampil tergantung peran: Pemilik / Kasir / Dapur (J.PERMS di shared.js).
   ===================================================================== */
(function () {
  "use strict";
  const J = window.Warjo;
  const Store = window.WarjoStore;
  const { esc } = J;
  const rp = J.formatCurrency;
  const $ = (s) => document.querySelector(s);
  const NEXT = ["Proses", "Mulai buat", "Tandai siap", "Selesaikan"];
  const QR_LIB = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js";
  const POLL_MS = 15000;

  /** Semua tab. perm = hak akses yang dibutuhkan (lihat J.PERMS). render diisi di bawah / oleh admin-erp.js. */
  const TABS = [
    { id: "orders", label: "Pesanan", perm: "orders" },
    { id: "menu", label: "Menu", perm: "menu" },
    { id: "categories", label: "Kategori", perm: "categories" },
    { id: "reports", label: "Laporan", perm: "reports" },
    { id: "finance", label: "Keuangan", perm: "finance" },
    { id: "customers", label: "Pelanggan", perm: "customers" },
    { id: "qr", label: "QR Meja", perm: "qr" },
    { id: "users", label: "Pengguna", perm: "users" },
    { id: "settings", label: "Pengaturan", perm: "settings" }
  ];
  const RENDERERS = {};
  let me = null; // { id, name, role }
  const can = (perm) => !!me && J.can(me.role, perm);

  let tab = "orders";
  let orderFilter = "aktif";
  let q = "";
  let cat = "Semua";
  let range = "today";
  let orders = [];
  let knownOrders = null;
  let unseen = 0;
  let busy = false;
  let pollTimer = null;
  let soundOn = localStorage.getItem("warjo_admin_sound") === "1";
  let audioCtx = null;

  const toast = (m) => {
    const t = $("#toast");
    t.textContent = m;
    t.style.display = "block";
    clearTimeout(toast.t);
    toast.t = setTimeout(() => (t.style.display = "none"), 2800);
  };
  const logo = `<img src="img/logo-warjo.png" alt="WARJO" width="166" height="64" />`;
  const modalOpen = () => $("#modal").classList.contains("open");
  const typing = () => ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement && document.activeElement.tagName);

  /** Jalankan aksi async dengan penanganan error & cegah klik ganda. */
  async function run(fn, okMessage) {
    if (busy) return;
    busy = true;
    try {
      await fn();
      if (okMessage) toast(okMessage);
    } catch (e) {
      console.error(e);
      toast(e.message || "Terjadi kesalahan.");
    } finally {
      busy = false;
    }
  }

  /* =================================================================
     Login
     ================================================================= */
  async function gate() {
    let ok = false;
    try { ok = await Store.session(); } catch (e) { console.error(e); }
    $("#login").classList.toggle("hidden", ok);
    $("#app").classList.toggle("hidden", !ok);
    if (!ok) return renderLogin();
    me = Store.me();
    $("#mode-pill").textContent = Store.mode === "supabase" ? "Online · Supabase" : "Mode lokal";
    $("#mode-pill").title = Store.mode === "supabase"
      ? "Data tersimpan di server. Pesanan dari HP mana pun masuk ke sini."
      : "Data hanya tersimpan di browser ini. Lihat README untuk menyambungkan ke Supabase.";
    $("#me-btn").textContent = `👤 ${me.name} · ${J.ROLES[me.role].label}`;
    applyBranding();
    buildTabs();
    updateSoundBtn();
    Store.watchOrders();
    await loadOrders();
    clearInterval(pollTimer);
    pollTimer = setInterval(() => { if (!document.hidden) loadOrders().then(softRender); }, POLL_MS);
    render();
  }

  async function renderLogin() {
    const form = $("#login-form");
    const err = `<p id="login-err" class="err" role="alert"></p>`;
    if (Store.authKind === "email") {
      form.dataset.kind = "email";
      form.innerHTML = `${logo}<h1>Masuk admin</h1>
        <label class="sr-only" for="email">Email</label>
        <input id="email" type="email" placeholder="Email" autocomplete="username" required />
        <label class="sr-only" for="password">Password</label>
        <input id="password" type="password" placeholder="Password" autocomplete="current-password" required />
        ${err}<button class="btn primary" type="submit">Masuk</button>`;
    } else if (!(await Store.hasPin())) {
      form.dataset.kind = "create";
      form.innerHTML = `${logo}<h1>Buat PIN admin</h1>
        <p class="hint">Belum ada PIN di perangkat ini. Buat PIN minimal 6 karakter.</p>
        <label class="sr-only" for="pin">PIN baru</label>
        <input id="pin" type="password" placeholder="PIN baru" autocomplete="new-password" minlength="6" required />
        <label class="sr-only" for="pin2">Ulangi PIN</label>
        <input id="pin2" type="password" placeholder="Ulangi PIN" autocomplete="new-password" minlength="6" required />
        ${err}<button class="btn primary" type="submit">Simpan PIN & masuk</button>
        <p class="hint small">Mode lokal: PIN hanya mengunci panel di browser ini. Untuk keamanan sungguhan, pakai mode Supabase (lihat README).</p>`;
    } else {
      form.dataset.kind = "pin";
      form.innerHTML = `${logo}<h1>Masuk admin</h1>
        <label class="sr-only" for="pin">PIN admin</label>
        <input id="pin" type="password" placeholder="PIN admin" autocomplete="current-password" required />
        ${err}<button class="btn primary" type="submit">Masuk</button>`;
    }
    const first = form.querySelector("input");
    if (first) first.focus();
  }

  $("#login-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const showErr = (m) => { $("#login-err").textContent = m; };
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    (async () => {
      try {
        if (form.dataset.kind === "email") {
          await Store.login({ email: $("#email").value.trim(), password: $("#password").value });
        } else if (form.dataset.kind === "create") {
          const a = $("#pin").value, b = $("#pin2").value;
          if (a.length < 6) return showErr("PIN minimal 6 karakter.");
          if (a !== b) return showErr("PIN tidak sama.");
          await Store.setPin(a);
        } else {
          await Store.login({ pin: $("#pin").value });
        }
        await gate();
      } catch (er) {
        showErr(er.message || "Gagal masuk.");
      } finally {
        btn.disabled = false;
      }
    })();
  });

  $("#logout").onclick = async () => {
    clearInterval(pollTimer);
    await Store.logout();
    knownOrders = null;
    me = null;
    tab = "orders";
    gate();
  };

  /** Tampilkan hanya tab yang boleh dibuka peran ini. */
  function buildTabs() {
    const allowed = TABS.filter((t) => can(t.perm));
    if (!allowed.some((t) => t.id === tab)) tab = allowed[0].id;
    $("#tabs").innerHTML = allowed.map((t) => `<button data-tab="${t.id}" class="${t.id === tab ? "on" : ""}" ${t.id === tab ? 'aria-current="page"' : ""}>${t.label}${t.id === "orders" ? ' <span id="badge-orders" class="pill"></span>' : t.id === "customers" ? ' <span id="badge-msgs" class="pill"></span>' : ""}</button>`).join("");
  }
  $("#tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (!b) return;
    tab = b.dataset.tab;
    document.querySelectorAll("[data-tab]").forEach((x) => {
      x.classList.toggle("on", x === b);
      if (x === b) x.setAttribute("aria-current", "page"); else x.removeAttribute("aria-current");
    });
    render();
    $("#view").focus();
  });

  /** Logo dari Pengaturan → Info usaha (juga dipakai sebagai favicon). */
  function applyBranding() {
    const logoUrl = Store.settings().logo;
    $("#bar-logo").src = logoUrl || "img/logo-warjo.png";
    const icon = document.querySelector('link[rel="icon"]');
    if (icon) icon.href = logoUrl || "img/icon-192.png";
  }

  /* ----- Akun saya: ganti PIN (lokal) / password (Supabase) ----- */
  $("#me-btn").onclick = () => {
    const local = Store.authKind === "pin";
    $("#modal").innerHTML = `<form class="dlg" id="mef" role="dialog" aria-modal="true" aria-labelledby="mef-title">
      <h3 id="mef-title">Akun saya</h3>
      <p class="small"><strong>${esc(me.name)}</strong>${me.email ? ` · ${esc(me.email)}` : ""} · peran <strong>${esc(J.ROLES[me.role].label)}</strong><br>${esc(J.ROLES[me.role].desc)}</p>
      <div class="f">
        ${local ? `<label class="wide">PIN lama<input type="password" name="old" autocomplete="current-password" required /></label>` : ""}
        <label>${local ? "PIN baru" : "Password baru"}<input type="password" name="new" minlength="6" autocomplete="new-password" required /></label>
        <label>Ulangi<input type="password" name="new2" minlength="6" autocomplete="new-password" required /></label>
      </div>
      <footer><button type="button" class="btn" id="cancel">Tutup</button><button class="btn primary">${local ? "Ganti PIN" : "Ganti password"}</button></footer></form>`;
    openModal();
    $("#cancel").onclick = closeModal;
    $("#mef").onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      if (f.get("new").length < 6) return toast("Minimal 6 karakter.");
      if (f.get("new") !== f.get("new2")) return toast("Ulangi belum sama.");
      run(async () => {
        if (local) await Store.changePin(f.get("old"), f.get("new"));
        else await Store.changeMyPassword(f.get("new"));
        closeModal();
      }, local ? "PIN diganti" : "Password diganti");
    };
  };

  /* =================================================================
     Notifikasi pesanan baru
     ================================================================= */
  function updateSoundBtn() {
    const b = $("#sound");
    b.textContent = soundOn ? "🔔 Bunyi nyala" : "🔕 Bunyi mati";
    b.setAttribute("aria-pressed", String(soundOn));
  }
  $("#sound").onclick = () => {
    soundOn = !soundOn;
    localStorage.setItem("warjo_admin_sound", soundOn ? "1" : "0");
    updateSoundBtn();
    if (soundOn) beep(); // klik ini sekaligus "membuka" audio di browser
  };
  function beep() {
    if (!soundOn) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const t = audioCtx.currentTime;
      [0, 0.22, 0.44].forEach((d, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = "sine";
        o.frequency.value = [880, 1175, 1568][i];
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(0.35, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.2);
        o.connect(g).connect(audioCtx.destination);
        o.start(t + d);
        o.stop(t + d + 0.22);
      });
    } catch (e) { /* audio tidak tersedia */ }
  }
  function updateTitle() {
    document.title = unseen ? `(${unseen}) Pesanan baru · Admin Warjo` : "Admin Warjo";
  }
  window.addEventListener("focus", () => { unseen = 0; updateTitle(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { unseen = 0; updateTitle(); } });

  async function loadOrders() {
    try {
      orders = await Store.listOrders();
    } catch (e) {
      console.error(e);
      toast(e.message);
      return;
    }
    const nums = new Set(orders.map((o) => o.orderNumber));
    if (knownOrders) {
      const fresh = orders.filter((o) => !knownOrders.has(o.orderNumber));
      if (fresh.length) {
        beep();
        toast(fresh.length === 1 ? `Pesanan baru #${fresh[0].orderNumber}` : `${fresh.length} pesanan baru`);
        if (document.hidden || !document.hasFocus()) { unseen += fresh.length; updateTitle(); }
      }
      fresh.forEach((o) => knownOrders.add(o.orderNumber));
    } else {
      knownOrders = nums;
    }
    updateBadge();
  }
  function updateBadge() {
    const n = orders.filter((o) => J.isActiveStatus(o.status)).length;
    $("#badge-orders").textContent = n || "";
  }

  Store.on("orders", () => loadOrders().then(softRender));
  Store.on("menu", () => { if (tab === "menu") softRender(); });
  Store.on("settings", () => { if (me) applyBranding(); if (["settings", "qr", "categories"].includes(tab)) softRender(); });

  /* =================================================================
     Tab Pesanan
     ================================================================= */
  const isToday = (ms) => J.dayKey(new Date(ms)) === J.dayKey(new Date());
  const isNew = (o) => o.status === 0 && Date.now() - o.createdAt < 3 * 60 * 1000;
  const sum = (list, f) => list.reduce((s, o) => s + (f ? f(o) : o.total), 0);

  /** Peringatan stok habis / menipis (≤ 5) untuk menu yang tampil di katalog. */
  const LOW_STOCK = 5;
  function lowStockAlert(menu) {
    const low = menu.filter((m) => m.active && m.stock <= LOW_STOCK).sort((a, b) => a.stock - b.stock);
    if (!low.length) return "";
    const out = low.filter((m) => m.stock <= 0);
    return `<div class="alert stock-alert" role="status"><strong>⚠ Peringatan stok:</strong> ${out.length ? `${out.length} menu habis` : ""}${out.length && low.length > out.length ? ", " : ""}${low.length > out.length ? `${low.length - out.length} menipis (≤ ${LOW_STOCK})` : ""}.
      <span class="stock-list">${low.slice(0, 12).map((m) => `<span class="${m.stock <= 0 ? "out" : ""}">${esc(m.name)} <b>${m.stock}</b></span>`).join("")}${low.length > 12 ? ` <span>+${low.length - 12} lagi</span>` : ""}</span>
      ${tab !== "menu" ? `<button class="btn sm" data-goto="menu">Atur stok</button>` : ""}</div>`;
  }

  const FILTERS = {
    aktif: ["Aktif", (o) => J.isActiveStatus(o.status)],
    belum: ["Belum lunas", (o) => o.status !== J.CANCELLED && o.paymentStatus !== "paid"],
    selesai: ["Selesai", (o) => o.status === J.DONE],
    batal: ["Dibatalkan", (o) => o.status === J.CANCELLED],
    semua: ["Semua", () => true]
  };

  function renderOrders() {
    const todays = orders.filter((o) => isToday(o.createdAt) && o.status !== J.CANCELLED);
    const paidToday = todays.filter((o) => o.paymentStatus === "paid");
    const active = orders.filter((o) => J.isActiveStatus(o.status));
    const unpaid = orders.filter(FILTERS.belum[1]);
    const rows = orders.filter(FILTERS[orderFilter][1]);
    $("#view").innerHTML = `
      <h2>Pesanan</h2>
      <p class="sub">Diperbarui otomatis saat pelanggan memesan. Nyalakan <strong>Bunyi</strong> di atas supaya ada suara tiap pesanan baru.</p>
      <div class="stats">
        <div class="stat"><b>${todays.length}</b><span>Pesanan hari ini</span></div>
        <div class="stat"><b>${rp(sum(paidToday))}</b><span>Pendapatan hari ini (lunas)</span></div>
        <div class="stat"><b>${active.length}</b><span>Belum selesai</span></div>
        <div class="stat ${unpaid.length ? "warn" : ""}"><b>${unpaid.length}</b><span>Belum lunas · ${rp(sum(unpaid))}</span></div>
      </div>
      ${lowStockAlert(Store.menuAll())}
      ${me.role === "dapur" ? `<p class="small">Peran Dapur: ubah status masak dengan tombol di tiap pesanan. Tanda lunas & pembatalan dilakukan kasir.</p>` : ""}
      <div class="toolbar"><div class="chips" role="group" aria-label="Filter pesanan">
        ${Object.entries(FILTERS).map(([k, [label]]) => `<button class="chip ${k === orderFilter ? "on" : ""}" data-f="${k}" aria-pressed="${k === orderFilter}">${label}</button>`).join("")}
      </div></div>
      ${rows.length ? `<div class="orders">${rows.map(orderCard).join("")}</div>`
        : `<div class="empty">Tidak ada pesanan di filter "${FILTERS[orderFilter][0]}". Pesanan dari katalog akan muncul di sini.</div>`}`;
    updateBadge();
  }

  function waLink(o) {
    if (!J.validWhatsapp(o.whatsapp)) return "";
    const name = o.customer || "Kak";
    const msg = o.status === 3
      ? `Halo ${name}, pesanan Warjo #${o.orderNumber} sudah siap ${o.mode === "dinein" ? "diantar" : "diambil di kasir"}. Total ${rp(o.total)}. Terima kasih!`
      : o.status === J.CANCELLED
        ? `Halo ${name}, mohon maaf pesanan Warjo #${o.orderNumber} kami batalkan.`
        : `Halo ${name}, ini Warjo soal pesanan #${o.orderNumber}.`;
    return `<a class="btn sm wa" href="https://wa.me/${J.waNumber(o.whatsapp)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">WhatsApp</a>`;
  }

  function orderCard(o) {
    const cancelled = o.status === J.CANCELLED;
    const active = J.isActiveStatus(o.status);
    const where = o.mode === "dinein" ? `Makan di tempat · <strong>Meja ${esc(o.tableNumber) || "-"}</strong>` : `Bawa pulang · ambil <strong>${esc(o.pickupTime)}</strong>`;
    const who = ([o.customer, o.whatsapp].filter(Boolean).map(esc).join(" · ") || "Tanpa nama") + (o.member ? ' <span class="member-tag">Member</span>' : ' <span class="member-tag guest">Tamu</span>');
    const time = new Date(o.createdAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    const date = isToday(o.createdAt) ? "" : new Date(o.createdAt).toLocaleDateString("id-ID", { day: "numeric", month: "short" }) + " ";
    const num = esc(o.orderNumber);
    return `<article class="order ${isNew(o) ? "new" : ""} ${cancelled ? "cancelled" : ""}">
      <header><h3>#${num}</h3><span class="st s${o.status}">${esc(J.statusLabel(o))}</span></header>
      <div class="where">${where}<br>${who} · ${date}${time}</div>
      <div class="pay"><span class="pay-pill ${esc(o.paymentStatus)}">${esc(J.PAYMENT_LABELS[o.paymentStatus] || "")}</span> ${esc(o.payment)}</div>
      ${o.note ? `<div class="where"><strong>Catatan:</strong> ${esc(o.note)}</div>` : ""}
      <ul>${o.items.map((i) => {
        const extra = [i.spicy && i.spicy !== "Tidak Pedas" ? i.spicy : "", ...(i.extras || []), i.note].filter(Boolean).map(esc).join(", ");
        return `<li><span>${i.qty}× ${esc(i.name)}${extra ? `<small>${extra}</small>` : ""}</span><span>${rp((i.price - (i.disc || 0)) * i.qty)}</span></li>`;
      }).join("")}</ul>
      <div class="sums">
        ${o.discount ? `<span>Diskon${o.voucher ? ` (${esc(o.voucher)})` : ""}: −${rp(o.discount)}</span>` : ""}
        ${o.fee ? `<span>Layanan: ${rp(o.fee)}</span>` : ""}
      </div>
      <footer>
        <strong>${rp(o.total)}</strong>
        <span class="acts">
          ${waLink(o)}
          ${can("orders.pay") && !cancelled && o.paymentStatus !== "paid" ? `<button class="btn sm ok" data-act="paid" data-num="${num}">Tandai lunas</button>` : ""}
          ${can("orders.pay") && !cancelled && o.paymentStatus === "paid" ? `<button class="btn sm" data-act="unpaid" data-num="${num}" title="Batalkan tanda lunas">Batal lunas</button>` : ""}
          ${can("orders.cancel") && active ? `<button class="btn sm danger" data-act="cancel" data-num="${num}">Batalkan</button>` : ""}
          ${active && o.status > 0 ? `<button class="btn sm" data-act="back" data-num="${num}">Mundur</button>` : ""}
          ${active ? `<button class="btn sm primary" data-act="adv" data-num="${num}">${NEXT[o.status]}</button>` : ""}
          ${can("orders.delete") && !active ? `<button class="btn sm danger" data-act="del" data-num="${num}">Hapus</button>` : ""}
        </span>
      </footer></article>`;
  }

  async function orderAction(act, num) {
    const o = orders.find((x) => x.orderNumber === num);
    if (!o) return;
    if (act === "adv" || act === "back") {
      const next = o.status + (act === "adv" ? 1 : -1);
      return run(async () => { await Store.updateOrder(num, { status: next }); await loadOrders(); render(); }, `#${num}: ${J.statusLabel(o, next)}`);
    }
    if (act === "paid" || act === "unpaid") {
      return run(async () => { await Store.updateOrder(num, { paymentStatus: act === "paid" ? "paid" : "unpaid" }); await loadOrders(); render(); },
        act === "paid" ? `#${num} ditandai lunas` : `Tanda lunas #${num} dibatalkan`);
    }
    if (act === "cancel") {
      if (!confirm(`Batalkan pesanan #${num}? Stok menu akan dikembalikan.${o.paymentStatus !== "unpaid" ? "\n\nPesanan ini sudah/mungkin sudah dibayar: jangan lupa kembalikan uangnya." : ""}`)) return;
      return run(async () => { await Store.cancelOrder(num); await loadOrders(); render(); }, `#${num} dibatalkan, stok dikembalikan`);
    }
    if (act === "del") {
      if (!confirm(`Hapus pesanan #${num} dari daftar? Data ini tidak ikut laporan lagi.`)) return;
      return run(async () => { await Store.deleteOrder(num); await loadOrders(); render(); }, `#${num} dihapus`);
    }
  }

  /* =================================================================
     Tab Menu
     ================================================================= */
  function renderMenu() {
    const menu = Store.menuAll();
    const tools = can("menu.edit") ? `<button class="btn" id="seed">Muat menu awal</button><button class="btn primary" id="add">Tambah menu</button>` : "";
    if (!menu.length) {
      $("#view").innerHTML = `<h2>Menu</h2><div class="empty">Belum ada menu.<br><br>${tools}</div>`;
      bindMenuTools();
      return;
    }
    const cats = ["Semua", ...new Set(menu.map((m) => m.category))];
    if (!cats.includes(cat)) cat = "Semua";
    const rows = menu.filter((m) => (cat === "Semua" || m.category === cat) && m.name.toLowerCase().includes(q.toLowerCase()));
    $("#view").innerHTML = `
      <h2>Menu</h2><p class="sub">${menu.length} menu · ${menu.filter((m) => m.stock <= 0).length} habis · ${menu.filter((m) => !m.active).length} disembunyikan · perubahan langsung tampil di katalog.</p>
      ${lowStockAlert(menu)}
      <div class="toolbar">
        <input id="q" type="search" placeholder="Cari menu..." value="${esc(q)}" aria-label="Cari menu" />
        <div class="chips" role="group" aria-label="Kategori">${cats.map((c) => `<button class="chip ${c === cat ? "on" : ""}" data-c="${esc(c)}" aria-pressed="${c === cat}">${esc(c)}</button>`).join("")}</div>
        ${tools}
      </div>
      ${rows.map((m) => `<div class="mrow ${m.active ? "" : "off"}">
        <img src="${esc(m.image)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='img/logo-warjo.png'" />
        <div><strong>${esc(m.name)}</strong><small>${esc(m.category)}${m.badge ? " · " + esc(m.badge) : ""}${J.discountActive(m) ? ` · <span class="disc">Diskon ${m.discountPercent}%</span>` : ""}</small></div>
        <div>${rp(m.price)}</div>
        <label class="sw">Stok <input class="stock ${m.stock <= 5 ? "low" : ""}" type="number" min="0" value="${m.stock}" data-stock="${esc(m.id)}" aria-label="Stok ${esc(m.name)}" /></label>
        <label class="sw"><input type="checkbox" data-active="${esc(m.id)}" ${m.active ? "checked" : ""} /> Tampil</label>
        <span>${can("menu.edit") ? `<button class="btn sm" data-edit="${esc(m.id)}">Ubah</button> <button class="btn sm danger" data-rm="${esc(m.id)}">Hapus</button>` : ""}</span>
      </div>`).join("") || `<div class="empty">Tidak ada menu yang cocok.</div>`}`;
    $("#q").oninput = (e) => {
      q = e.target.value;
      const p = e.target.selectionStart;
      renderMenu();
      const i = $("#q");
      i.focus();
      i.setSelectionRange(p, p);
    };
    document.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => { cat = b.dataset.c; render(); }));
    bindMenuTools();
    document.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => openForm(b.dataset.edit)));
    document.querySelectorAll("[data-stock]").forEach((i) => (i.onchange = () =>
      run(() => Store.patchMenuItem(i.dataset.stock, { stock: Math.max(0, Math.floor(+i.value || 0)) }), "Stok tersimpan")));
    document.querySelectorAll("[data-active]").forEach((i) => (i.onchange = () =>
      run(() => Store.patchMenuItem(i.dataset.active, { active: i.checked }), i.checked ? "Menu ditampilkan" : "Menu disembunyikan")));
    document.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => {
      const m = menu.find((x) => x.id === b.dataset.rm);
      if (confirm(`Hapus "${m.name}" dari menu?`)) run(() => Store.deleteMenuItem(m.id), "Menu dihapus");
    }));
  }

  function bindMenuTools() {
    if (!can("menu.edit")) return;
    $("#add").onclick = () => openForm();
    $("#seed").onclick = () => {
      const has = Store.menuAll().length;
      if (has && !confirm("Ganti SEMUA menu sekarang dengan 20 menu awal? Perubahan harga, stok, dan menu baru akan hilang.")) return;
      run(() => Store.replaceMenu(window.WARJO_SEED_MENU), "Menu awal dimuat");
    };
  }

  function openForm(id) {
    const menu = Store.menuAll();
    const m = menu.find((x) => x.id === id) || {
      name: "", category: "Makanan", price: 0, stock: 10, image: "", badge: "", active: true, description: "", extras: [], tags: [], discountPercent: 0, discountUntil: ""
    };
    const cats = [...new Set([...Store.settings().categories.map((c) => c.name), m.category].filter(Boolean))];
    const isData = String(m.image).startsWith("data:");
    $("#modal").innerHTML = `<form class="dlg" id="mf" role="dialog" aria-modal="true" aria-labelledby="mf-title"><h3 id="mf-title">${id ? "Ubah menu" : "Tambah menu"}</h3><div class="f">
      <label class="wide">Nama<input name="name" value="${esc(m.name)}" maxlength="60" required /></label>
      <label>Kategori<select name="category" required>${cats.map((c) => `<option ${c === m.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select><small>Atur daftar kategori di tab Kategori.</small></label>
      <label>Label<select name="badge"><option value="">Tanpa label</option><option ${m.badge === "Terlaris" ? "selected" : ""}>Terlaris</option><option ${m.badge === "Baru" ? "selected" : ""}>Baru</option></select></label>
      <label>Harga (Rp)<input name="price" type="number" min="0" step="500" value="${m.price}" required /></label>
      <label>Stok<input name="stock" type="number" min="0" value="${m.stock}" required /></label>
      <label>Diskon (%)<input name="discountPercent" type="number" min="0" max="100" value="${m.discountPercent || 0}" /></label>
      <label>Diskon sampai<input name="discountUntil" type="date" value="${esc(m.discountUntil || "")}" /><small>Kosongkan = tanpa batas</small></label>
      <label class="wide">Foto (alamat gambar atau unggah)
        <input name="image" value="${isData ? "" : esc(m.image)}" placeholder="img/menu/nama-file.jpg atau https://..." />
        <input id="file" type="file" accept="image/*" />
        <small id="file-note">${isData ? "Memakai foto unggahan." : ""}</small></label>
      <label class="wide">Deskripsi<textarea name="description" rows="2" maxlength="300">${esc(m.description)}</textarea></label>
      <label class="wide">Kata kunci pencarian (pisahkan koma)<input name="tags" value="${esc((m.tags || []).join(", "))}" placeholder="nasi, pedas, best seller" /></label>
      <label class="wide">Tambahan / extra (satu per baris: nama | harga)<textarea name="extras" rows="3">${(m.extras || []).map((e) => `${esc(e.label)} | ${e.price}`).join("\n")}</textarea></label>
      <label class="chk"><input type="checkbox" name="active" ${m.active !== false ? "checked" : ""} /> Tampil di katalog</label>
    </div><footer><button type="button" class="btn" id="cancel">Batal</button><button class="btn primary">Simpan menu</button></footer></form>`;
    openModal();
    let uploaded = isData ? m.image : "";
    $("#cancel").onclick = closeModal;
    $("#file").onchange = (e) => J.shrinkImage(e.target.files[0], 640, "image/jpeg", (d) => {
      if (!d) return toast("Gambar tidak bisa dibaca.");
      uploaded = d;
      $("#file-note").textContent = "Foto baru siap disimpan.";
    });
    $("#mf").onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const name = f.get("name").trim();
      if (!name) return toast("Nama menu wajib diisi.");
      const data = {
        name,
        category: f.get("category").trim() || "Lainnya",
        badge: f.get("badge"),
        price: Math.max(0, Math.round(+f.get("price") || 0)),
        stock: Math.max(0, Math.floor(+f.get("stock") || 0)),
        discountPercent: Math.min(100, Math.max(0, Math.round(+f.get("discountPercent") || 0))),
        discountUntil: f.get("discountUntil") || "",
        image: uploaded || f.get("image").trim() || "img/logo-warjo.png",
        description: f.get("description").trim(),
        tags: f.get("tags").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
        active: f.has("active"),
        extras: f.get("extras").split("\n").map((l) => l.split("|")).filter((p) => p[0].trim()).map((p) => ({ label: p[0].trim(), price: Math.max(0, +p[1] || 0) }))
      };
      if (!data.tags.length) data.tags = [data.category.toLowerCase(), ...name.toLowerCase().split(/\s+/)];
      let itemId = id;
      if (!itemId) {
        const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "menu";
        itemId = base;
        let n = 2;
        while (menu.some((x) => x.id === itemId)) itemId = `${base}-${n++}`;
      }
      run(async () => { await Store.saveMenuItem({ ...m, ...data, id: itemId }); closeModal(); }, "Menu tersimpan");
    };
  }

  /* =================================================================
     Tab Laporan
     ================================================================= */
  const RANGES = { today: "Hari ini", d7: "7 hari", d30: "30 hari", all: Store.mode === "supabase" ? "90 hari" : "Semua" };
  const startOfToday = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime(); };
  function inRange(o, r = range) { return rangeHas(o.createdAt, r); }
  function rangeHas(ms, r = range) {
    const start = startOfToday();
    if (r === "today") return ms >= start;
    if (r === "d7") return ms >= start - 6 * 864e5;
    if (r === "d30") return ms >= start - 29 * 864e5;
    return true;
  }
  const dayLabel = (key, opts = { weekday: "short", day: "numeric", month: "short" }) => new Date(`${key}T00:00:00`).toLocaleDateString("id-ID", opts);
  /**
   * Potongan waktu untuk grafik: per jam (Hari ini) atau per hari (periode lain, hari kosong tetap tampil).
   * firstMs: data paling awal (untuk "Semua").
   */
  function periodBuckets(r, firstMs) {
    if (r === "today") {
      const h = new Date().getHours();
      return Array.from({ length: h + 1 }, (_, i) => ({ key: `h${i}`, label: `Jam ${J.pad(i)}.00–${J.pad(i)}.59`, short: `${J.pad(i)}` }));
    }
    const today = startOfToday();
    const n = r === "d7" ? 7 : r === "d30" ? 30 : Math.min(90, Math.max(7, Math.ceil((today - (firstMs || today)) / 864e5) + 1));
    return Array.from({ length: n }, (_, i) => {
      const d = new Date(today - (n - 1 - i) * 864e5);
      const key = J.dayKey(d);
      return { key, label: dayLabel(key, { weekday: "long", day: "numeric", month: "long" }), short: dayLabel(key, { day: "numeric", month: "short" }) };
    });
  }
  const bucketKey = (ms, r = range) => (r === "today" ? `h${new Date(ms).getHours()}` : J.dayKey(new Date(ms)));

  /* ----- grafik kolom (SVG). Satu sumbu, warna dari palet tervalidasi (--series-1/2 di admin.css) ----- */
  /** Angka sumbu ringkas: 0 · 500rb · 1,5jt */
  function compactRp(v) {
    if (v >= 1e6) return `${(v / 1e6).toLocaleString("id-ID", { maximumFractionDigits: 1 })}jt`;
    if (v >= 1e3) return `${(v / 1e3).toLocaleString("id-ID", { maximumFractionDigits: 0 })}rb`;
    return String(v);
  }
  function niceMax(v) {
    if (v <= 0) return 1;
    const p = 10 ** Math.floor(Math.log10(v));
    for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  /**
   * cats: [{ key, label, short }] · series: [{ name, cls, values: [number] }] · fmt: format nilai tooltip.
   * Kembalikan HTML: legenda (≥ 2 seri), SVG, dan target hover/fokus per kategori.
   */
  function columnChart({ cats, series, fmt = rp, axis = compactRp, title }) {
    const W = 760, H = 240, L = 52, R = 8, T = 22, B = 26;
    const pw = W - L - R, ph = H - T - B;
    const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
    const y = (v) => T + ph - (v / max) * ph;
    const band = pw / cats.length;
    const k = series.length;
    const bw = Math.max(2, Math.min(24, (band * 0.72 - 2 * (k - 1)) / k));
    const groupW = bw * k + 2 * (k - 1);
    const every = Math.ceil(cats.length / 10);
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
    // label nilai hanya di kolom tertinggi seri pertama (selektif)
    const s0 = series[0].values;
    const peak = s0.indexOf(Math.max(...s0));
    const bar = (x, v, cls) => {
      if (v <= 0) return "";
      const top = y(v), h = T + ph - top, r = Math.min(4, h, bw / 2);
      return `<path class="${cls}" d="M${x},${T + ph}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${T + ph}Z"/>`;
    };
    const svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title || "Grafik")}">
      ${ticks.map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="ax" x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${esc(axis(t))}</text>`).join("")}
      ${cats.map((c, i) => {
        const x0 = L + band * i + (band - groupW) / 2;
        const bars = series.map((s, j) => bar(x0 + j * (bw + 2), s.values[i], s.cls)).join("");
        const lbl = i % every === 0 || i === cats.length - 1 ? `<text class="ax" x="${L + band * i + band / 2}" y="${H - 8}" text-anchor="middle">${esc(c.short)}</text>` : "";
        const peakLbl = i === peak && s0[i] > 0 ? `<text class="val" x="${x0 + bw / 2}" y="${y(s0[i]) - 6}" text-anchor="middle">${esc(axis(s0[i]))}</text>` : "";
        return bars + lbl + peakLbl;
      }).join("")}
    </svg>`;
    // target hover/fokus: satu per kategori, selebar pita (lebih besar dari batangnya)
    const hits = cats.map((c, i) => {
      const tip = JSON.stringify({ t: c.label, rows: series.map((s) => [s.cls, s.name, fmt(s.values[i])]) });
      const aria = `${c.label}: ${series.map((s) => `${s.name} ${fmt(s.values[i])}`).join(", ")}`;
      return `<span class="hit" tabindex="0" style="left:${((L + band * i) / W) * 100}%;width:${(band / W) * 100}%;top:${(T / H) * 100}%;height:${(ph / H) * 100}%" data-tip='${esc(tip)}' aria-label="${esc(aria)}"></span>`;
    }).join("");
    const legend = k > 1 ? `<div class="legend">${series.map((s) => `<span><i class="sw ${s.cls}"></i>${esc(s.name)}</span>`).join("")}</div>` : "";
    return `${legend}<div class="chart-scroll"><div class="chart-wrap">${svg}${hits}</div></div>`;
  }
  // tooltip grafik (dibangun dengan textContent; label berasal dari data)
  function showTip(el) {
    const tipEl = $("#chart-tip");
    let d;
    try { d = JSON.parse(el.dataset.tip); } catch (e) { return; }
    tipEl.replaceChildren();
    const h = document.createElement("div");
    h.className = "tt";
    h.textContent = d.t;
    tipEl.append(h);
    d.rows.forEach(([cls, name, val]) => {
      const row = document.createElement("div");
      row.className = "tr";
      const key = document.createElement("i");
      key.className = `key ${cls}`;
      const b = document.createElement("b");
      b.textContent = val;
      const s = document.createElement("span");
      s.textContent = name;
      row.append(key, b, s);
      tipEl.append(row);
    });
    tipEl.hidden = false;
    const r = el.getBoundingClientRect();
    const tw = tipEl.offsetWidth;
    tipEl.style.left = `${Math.min(window.innerWidth - tw - 8, Math.max(8, r.left + r.width / 2 - tw / 2))}px`;
    tipEl.style.top = `${Math.max(8, r.top + window.scrollY - tipEl.offsetHeight - 6)}px`;
    document.querySelectorAll(".hit.on").forEach((x) => x.classList.remove("on"));
    el.classList.add("on");
  }
  function hideTip() {
    $("#chart-tip").hidden = true;
    document.querySelectorAll(".hit.on").forEach((x) => x.classList.remove("on"));
  }
  document.addEventListener("pointerover", (e) => { const h = e.target.closest && e.target.closest(".hit"); if (h) showTip(h); });
  document.addEventListener("pointerout", (e) => { if (e.target.closest && e.target.closest(".hit")) hideTip(); });
  document.addEventListener("focusin", (e) => { if (e.target.classList && e.target.classList.contains("hit")) showTip(e.target); });
  document.addEventListener("focusout", (e) => { if (e.target.classList && e.target.classList.contains("hit")) hideTip(); });

  let visits = null; // { "YYYY-MM-DD": jumlah }
  function renderReports() {
    if (visits === null) {
      visits = {};
      Store.visitStats().then((v) => { visits = v || {}; if (tab === "reports") softRender(); }).catch(console.error);
    }
    const list = orders.filter(inRange);
    const valid = list.filter((o) => o.status !== J.CANCELLED);
    const paid = valid.filter((o) => o.paymentStatus === "paid");
    const revenue = sum(paid);
    const unpaid = valid.filter((o) => o.paymentStatus !== "paid");

    const items = {};
    valid.forEach((o) => o.items.forEach((i) => {
      const r = (items[i.name] = items[i.name] || { qty: 0, total: 0 });
      r.qty += i.qty;
      r.total += (i.price - (i.disc || 0)) * i.qty;
    }));
    const top = Object.entries(items).sort((a, b) => b[1].qty - a[1].qty).slice(0, 10);
    const maxQty = top.length ? top[0][1].qty : 1;

    const methods = {};
    valid.forEach((o) => {
      const r = (methods[o.payment] = methods[o.payment] || { n: 0, paid: 0 });
      r.n++;
      if (o.paymentStatus === "paid") r.paid += o.total;
    });

    // tren per jam / per hari
    const buckets = periodBuckets(range, Math.min(...orders.map((o) => o.createdAt), Date.now()));
    const idx = Object.fromEntries(buckets.map((b, i) => [b.key, i]));
    const revSeries = buckets.map(() => 0), cntSeries = buckets.map(() => 0);
    valid.forEach((o) => {
      const i = idx[bucketKey(o.createdAt)];
      if (i == null) return;
      cntSeries[i]++;
      if (o.paymentStatus === "paid") revSeries[i] += o.total;
    });
    const visitIn = range === "today" ? (visits[J.dayKey(new Date())] || 0)
      : buckets.reduce((s, b) => s + (visits[b.key] || 0), 0);
    const dineIn = valid.filter((o) => o.mode === "dinein").length;
    const dayRows = range === "today" ? [] : buckets.map((b, i) => ({ ...b, n: cntSeries[i], paid: revSeries[i], v: visits[b.key] || 0 })).filter((r) => r.n || r.v).reverse();

    $("#view").innerHTML = `
      <h2>Laporan Penjualan & Analitik</h2>
      <p class="sub">Pendapatan dihitung dari pesanan yang sudah <strong>Lunas</strong>. Pesanan dibatalkan tidak dihitung. Laba/rugi ada di tab Keuangan.</p>
      <div class="toolbar">
        <div class="chips" role="group" aria-label="Periode">${Object.entries(RANGES).map(([k, l]) => `<button class="chip ${k === range ? "on" : ""}" data-r="${k}" aria-pressed="${k === range}">${l}</button>`).join("")}</div>
        <button class="btn" id="csv" ${list.length ? "" : "disabled"}>Unduh CSV</button>
      </div>
      <div class="stats">
        <div class="stat"><b>${rp(revenue)}</b><span>Pendapatan (lunas)</span></div>
        <div class="stat"><b>${valid.length}</b><span>Pesanan</span></div>
        <div class="stat"><b>${rp(paid.length ? revenue / paid.length : 0)}</b><span>Rata-rata per pesanan</span></div>
        <div class="stat ${unpaid.length ? "warn" : ""}"><b>${rp(sum(unpaid))}</b><span>Belum lunas (${unpaid.length})</span></div>
        <div class="stat"><b>${visitIn.toLocaleString("id-ID")}</b><span>Pengunjung katalog</span></div>
        <div class="stat"><b>${visitIn ? `${Math.round((valid.length / visitIn) * 100)}%` : "–"}</b><span>Konversi (pesanan ÷ pengunjung)</span></div>
        <div class="stat"><b>${list.length - valid.length}</b><span>Dibatalkan</span></div>
        <div class="stat"><b>${dineIn} / ${valid.length - dineIn}</b><span>Makan di tempat / bawa pulang</span></div>
      </div>
      <section class="card">
        <h3>Tren pendapatan ${range === "today" ? "per jam hari ini" : "per hari"}</h3>
        ${revenue ? columnChart({ cats: buckets, series: [{ name: "Pendapatan (lunas)", cls: "s1", values: revSeries }], title: "Tren pendapatan" })
          : `<p class="small">Belum ada pendapatan lunas di periode ini.</p>`}
      </section>
      ${valid.length ? `
      <div class="report-grid">
        <section class="card">
          <h3>Menu terlaris</h3>
          <table class="tbl"><thead><tr><th>Menu</th><th class="num">Porsi</th><th class="num">Penjualan</th></tr></thead><tbody>
            ${top.map(([name, r]) => `<tr><td>${esc(name)}<span class="bar" style="width:${Math.round((r.qty / maxQty) * 100)}%"></span></td><td class="num">${r.qty}</td><td class="num">${rp(r.total)}</td></tr>`).join("")}
          </tbody></table>
        </section>
        <section class="card">
          <h3>Metode pembayaran</h3>
          <table class="tbl"><thead><tr><th>Metode</th><th class="num">Pesanan</th><th class="num">Lunas</th></tr></thead><tbody>
            ${Object.entries(methods).sort((a, b) => b[1].n - a[1].n).map(([m, r]) => `<tr><td>${esc(m)}</td><td class="num">${r.n}</td><td class="num">${rp(r.paid)}</td></tr>`).join("")}
          </tbody></table>
        </section>
      </div>` : `<div class="empty">Belum ada pesanan di periode ini.</div>`}
      ${dayRows.length ? `
      <section class="card">
        <h3>Per hari (tabel)</h3>
        <table class="tbl"><thead><tr><th>Tanggal</th><th class="num">Pengunjung</th><th class="num">Pesanan</th><th class="num">Pendapatan</th></tr></thead><tbody>
          ${dayRows.map((r) => `<tr><td>${esc(dayLabel(r.key))}</td><td class="num">${r.v}</td><td class="num">${r.n}</td><td class="num">${rp(r.paid)}</td></tr>`).join("")}
        </tbody></table>
      </section>` : ""}`;
    document.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => { range = b.dataset.r; render(); }));
    $("#csv").onclick = () => exportCSV(list);
  }

  function exportCSV(list) {
    const rows = [["Nomor", "Tanggal", "Jam", "Mode", "Meja", "Nama", "WhatsApp", "Jam Ambil", "Item", "Subtotal", "Diskon", "Voucher", "Biaya Layanan", "Total", "Metode Bayar", "Status Bayar", "Status"]];
    list.slice().sort((a, b) => a.createdAt - b.createdAt).forEach((o) => {
      const d = new Date(o.createdAt);
      rows.push([
        o.orderNumber, J.dayKey(d), `${J.pad(d.getHours())}:${J.pad(d.getMinutes())}`, o.mode === "dinein" ? "Makan di tempat" : "Bawa pulang",
        o.tableNumber, o.customer, o.whatsapp, o.pickupTime, o.items.map((i) => `${i.qty}x ${i.name}`).join("; "),
        o.subtotal, o.discount, o.voucher || "", o.fee, o.total, o.payment, J.PAYMENT_LABELS[o.paymentStatus] || "", J.statusLabel(o)
      ]);
    });
    J.downloadText(`laporan-warjo-${RANGES[range].toLowerCase().replace(/\s+/g, "-")}-${J.dayKey(new Date())}.csv`, J.toCSV(rows));
  }

  /* =================================================================
     Tab QR Meja
     ================================================================= */
  function defaultBase() {
    return localStorage.getItem("warjo_qr_base") || new URL("index.html", location.href).href;
  }
  function renderQR() {
    const base = defaultBase();
    let host = "";
    try { host = new URL(base).hostname; } catch (e) { /* alamat tidak valid */ }
    const localOnly = !host || /^(localhost|127\.|\[::1\])/.test(host) || base.startsWith("file:");
    const n = Store.settings().tableCount;
    $("#view").innerHTML = `
      <h2>QR Meja</h2>
      <p class="sub">Tempel di tiap meja. Pelanggan scan → katalog langsung terbuka dengan nomor meja terisi.</p>
      <div class="toolbar">
        <input id="qr-base" type="url" value="${esc(base)}" aria-label="Alamat katalog" class="grow" />
        <button class="btn" id="qr-save">Pakai alamat ini</button>
        <button class="btn primary" id="qr-print">Cetak</button>
      </div>
      ${localOnly ? `<div class="alert">Alamat ini hanya bisa dibuka dari komputer ini, jadi QR-nya <strong>tidak akan jalan di HP pelanggan</strong>. Isi alamat web katalog setelah di-hosting (mis. <code>https://pesan.warjo.id/</code>), lalu tekan "Pakai alamat ini".</div>` : ""}
      <div id="qr-grid" class="qr-grid"><p class="sub">Membuat ${n} QR...</p></div>`;
    $("#qr-save").onclick = () => {
      const v = $("#qr-base").value.trim();
      try { new URL(v); } catch (e) { return toast("Alamat tidak valid. Contoh: https://pesan.warjo.id/"); }
      localStorage.setItem("warjo_qr_base", v);
      renderQR();
    };
    $("#qr-print").onclick = () => window.print();
    J.loadScript(QR_LIB).then(() => {
      const grid = $("#qr-grid");
      if (!grid) return;
      grid.innerHTML = Array.from({ length: n }, (_, i) => {
        const url = `${base}${base.includes("?") ? "&" : "?"}meja=${i + 1}`;
        const qr = window.qrcode(0, "M");
        qr.addData(url);
        qr.make();
        return `<figure class="qr-card">${qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}
          <figcaption><strong>Meja ${i + 1}</strong><span>Scan untuk pesan</span></figcaption></figure>`;
      }).join("");
    }).catch(() => {
      const grid = $("#qr-grid");
      if (grid) grid.innerHTML = `<div class="alert">Pembuat QR gagal dimuat (perlu internet). Coba lagi nanti.</div>`;
    });
  }

  /* =================================================================
     Tab Pengaturan
     ================================================================= */
  function renderSettings() {
    const s = Store.settings();
    const vouchers = Object.entries(s.vouchers || {}).filter(([, v]) => v && v.active !== false)
      .map(([code, v]) => `${code} | ${v.flat} | ${v.label || ""}`).join("\n");
    $("#view").innerHTML = `
      <h2>Pengaturan</h2>
      <p class="sub">Berlaku langsung di katalog pelanggan setelah disimpan.</p>
      <form id="sf" class="settings">
        <section class="card">
          <h3>Jam buka</h3>
          <label class="chk"><input type="checkbox" name="open24h" ${s.open24h ? "checked" : ""} /> Buka 24 jam</label>
          <div class="f two">
            <label>Buka<input type="time" name="openTime" value="${esc(s.openTime)}" /></label>
            <label>Tutup<input type="time" name="closeTime" value="${esc(s.closeTime)}" /></label>
          </div>
          <small>Di luar jam buka pelanggan tetap bisa lihat menu, tapi tidak bisa memesan. Jam tutup lewat tengah malam (mis. 16:00–02:00) didukung.</small>
        </section>
        <section class="card">
          <h3>Pesanan</h3>
          <div class="f two">
            <label>Jumlah meja<input type="number" name="tableCount" min="1" max="200" value="${s.tableCount}" /></label>
            <label>Biaya layanan (Rp)<input type="number" name="serviceFee" min="0" step="500" value="${s.serviceFee}" /></label>
            <label>Estimasi dasar (menit)<input type="number" name="estimateBase" min="0" value="${s.estimateBase}" /></label>
            <label>Tambahan per antrean (menit)<input type="number" name="estimatePerOrder" min="0" value="${s.estimatePerOrder}" /></label>
            <label>Jeda minimal ambil (menit)<input type="number" name="minPickupMinutes" min="0" value="${s.minPickupMinutes}" /></label>
          </div>
          <small>Estimasi = dasar + (tambahan × pesanan yang sedang antre).</small>
        </section>
        <section class="card">
          <h3>Voucher</h3>
          <label>Satu per baris: <code>KODE | potongan Rp | keterangan</code>
            <textarea name="vouchers" rows="4" placeholder="WARJO5 | 5000 | Potongan Rp5.000">${esc(vouchers)}</textarea></label>
          <small>Hapus barisnya untuk menonaktifkan voucher. Kode: huruf/angka, 3–20 karakter.</small>
        </section>
        <section class="card">
          <h3>QRIS</h3>
          <p class="small">Unggah gambar QRIS statis dari bank/e-wallet Warjo. Gambar ini ditampilkan ke pelanggan yang memilih QRIS / Dompet Digital. Pembayaran tetap dicek kasir lalu ditandai <strong>Lunas</strong> di tab Pesanan.</p>
          <div class="qris-row">
            ${s.qrisImage ? `<img id="qris-preview" src="${esc(s.qrisImage)}" alt="QRIS saat ini" />` : `<div id="qris-preview" class="qris-empty">Belum ada QRIS</div>`}
            <div>
              <input id="qris-file" type="file" accept="image/*" aria-label="Unggah gambar QRIS" />
              ${s.qrisImage ? `<button type="button" class="btn sm danger" id="qris-remove">Hapus QRIS</button>` : ""}
            </div>
          </div>
        </section>
        <section class="card">
          <h3>Info usaha & tampilan</h3>
          <p class="small">Tampil di halaman Tentang Kami, Kontak Kami, dan footer katalog. Lokasi peta: tulis alamat lengkap atau nama tempat seperti yang dicari di Google Maps.</p>
          <div class="f two">
            <label>Nama usaha<input name="bizName" maxlength="40" value="${esc(s.business.name)}" /></label>
            <label>Slogan singkat<input name="bizTagline" maxlength="80" value="${esc(s.business.tagline)}" /></label>
            <label class="wide">Alamat<input name="bizAddress" maxlength="200" value="${esc(s.business.address)}" placeholder="Jl. ..., Kota" /></label>
            <label>Telepon / WhatsApp<input name="bizPhone" maxlength="20" value="${esc(s.business.phone)}" placeholder="08123456789" /></label>
            <label>Email resmi<input name="bizEmail" type="email" maxlength="120" value="${esc(s.business.email)}" placeholder="halo@warjo.id" /></label>
            <label>Instagram (tanpa @)<input name="bizInstagram" maxlength="40" value="${esc(s.business.instagram)}" /></label>
            <label>Lokasi peta (Google Maps)<input name="bizMaps" maxlength="200" value="${esc(s.business.mapsQuery)}" placeholder="sama dengan alamat, atau nama tempat" /></label>
          </div>
          <div class="qris-row" style="margin-top:12px">
            ${s.logo ? `<img id="logo-preview" src="${esc(s.logo)}" alt="Logo saat ini" />` : `<div id="logo-preview" class="qris-empty">Logo bawaan Warjo</div>`}
            <div>
              <label class="small" for="logo-file">Logo toko (juga jadi favicon)</label>
              <input id="logo-file" type="file" accept="image/*" />
              ${s.logo ? `<button type="button" class="btn sm danger" id="logo-remove">Pakai logo bawaan</button>` : ""}
            </div>
          </div>
        </section>
        <div class="save-row"><button class="btn primary">Simpan pengaturan</button></div>
      </form>
      <section class="card">
        <h3>Keamanan</h3>
        <p class="small">Ganti ${Store.authKind === "pin" ? "PIN" : "password"} lewat tombol nama kamu di bagian atas. Tambah kasir/dapur di tab <strong>Pengguna</strong>.
        ${Store.authKind === "pin" ? "Mode lokal: PIN hanya mengunci panel di browser ini. Untuk keamanan sungguhan, sambungkan ke Supabase (README)." : "Hak akses tiap peran juga dicek di database (Row Level Security)."}</p>
      </section>`;

    let qris = s.qrisImage;
    $("#qris-file").onchange = (e) => J.shrinkImage(e.target.files[0], 800, "image/png", (d) => {
      if (!d) return toast("Gambar tidak bisa dibaca.");
      qris = d;
      $("#qris-preview").outerHTML = `<img id="qris-preview" src="${d}" alt="QRIS baru" />`;
      toast("QRIS siap. Tekan Simpan pengaturan.");
    });
    const rm = $("#qris-remove");
    if (rm) rm.onclick = () => { qris = ""; $("#qris-preview").outerHTML = `<div id="qris-preview" class="qris-empty">QRIS akan dihapus saat disimpan</div>`; };
    let logoImg = s.logo;
    $("#logo-file").onchange = (e) => J.shrinkImage(e.target.files[0], 320, "image/png", (d) => {
      if (!d) return toast("Gambar tidak bisa dibaca.");
      logoImg = d;
      $("#logo-preview").outerHTML = `<img id="logo-preview" src="${d}" alt="Logo baru" />`;
      toast("Logo siap. Tekan Simpan pengaturan.");
    });
    const lrm = $("#logo-remove");
    if (lrm) lrm.onclick = () => { logoImg = ""; $("#logo-preview").outerHTML = `<div id="logo-preview" class="qris-empty">Logo bawaan dipakai lagi saat disimpan</div>`; };

    $("#sf").onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const vouchersOut = {};
      for (const line of f.get("vouchers").split("\n").map((l) => l.trim()).filter(Boolean)) {
        const [code, flat, ...label] = line.split("|").map((x) => x.trim());
        const key = (code || "").toUpperCase();
        if (!/^[A-Z0-9]{3,20}$/.test(key)) return toast(`Kode voucher "${code}" tidak valid.`);
        if (!(+flat > 0)) return toast(`Potongan voucher ${key} harus lebih dari 0.`);
        vouchersOut[key] = { flat: Math.round(+flat), label: label.join(" | ") || `Potongan ${rp(+flat)}`, active: true };
      }
      const open24h = f.has("open24h");
      if (!open24h && (!f.get("openTime") || !f.get("closeTime"))) return toast("Isi jam buka dan jam tutup.");
      const phone = f.get("bizPhone").trim(), email = f.get("bizEmail").trim();
      if (phone && !J.validWhatsapp(phone) && !/^[0-9+\-\s()]{6,20}$/.test(phone)) return toast("Nomor telepon belum valid.");
      if (email && !J.validEmail(email)) return toast("Email resmi belum valid.");
      run(() => Store.saveSettings({
        ...s,
        open24h,
        openTime: f.get("openTime") || s.openTime,
        closeTime: f.get("closeTime") || s.closeTime,
        tableCount: +f.get("tableCount"),
        serviceFee: +f.get("serviceFee"),
        estimateBase: +f.get("estimateBase"),
        estimatePerOrder: +f.get("estimatePerOrder"),
        minPickupMinutes: +f.get("minPickupMinutes"),
        vouchers: vouchersOut,
        qrisImage: qris,
        logo: logoImg,
        business: {
          name: f.get("bizName").trim() || "Warjo", tagline: f.get("bizTagline").trim(), address: f.get("bizAddress").trim(),
          phone, email, instagram: f.get("bizInstagram").trim().replace(/^@/, ""), mapsQuery: f.get("bizMaps").trim()
        }
      }), "Pengaturan tersimpan");
    };
  }

  /* =================================================================
     Tab Kategori (Pemilik)
     ================================================================= */
  const catThumb = (c) => (c.image ? `<img src="${esc(c.image)}" alt="" />` : `<span class="cat-ico" aria-hidden="true">${esc(c.icon || "🍽️")}</span>`);
  function renderCategories() {
    const s = Store.settings();
    const menu = Store.menuAll();
    const count = (name) => menu.filter((m) => m.category === name).length;
    const orphan = [...new Set(menu.map((m) => m.category))].filter((c) => !s.categories.some((x) => x.name === c));
    $("#view").innerHTML = `
      <h2>Kategori</h2>
      <p class="sub">Urutan di sini = urutan tombol kategori di katalog. Gambar/ikon tampil di tombol kategori. Kategori bertanda 🌶 menampilkan pilihan level pedas.</p>
      <div class="toolbar"><span class="grow"></span><button class="btn primary" id="cat-add">Tambah kategori</button></div>
      ${orphan.length ? `<div class="alert">Ada menu dengan kategori yang belum terdaftar: ${orphan.map((c) => `<button class="btn sm" data-cat-adopt="${esc(c)}">+ ${esc(c)}</button>`).join(" ")}</div>` : ""}
      ${s.categories.map((c, i) => `<div class="crow">
        <span class="cat-thumb">${catThumb(c)}</span>
        <div><strong>${esc(c.name)}</strong>${c.spicy ? ' <span title="Ada pilihan level pedas">🌶</span>' : ""}<small>${count(c.name)} menu</small></div>
        <span class="acts">
          <button class="btn sm" data-cat-move="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Naikkan ${esc(c.name)}">↑</button>
          <button class="btn sm" data-cat-move="${i}" data-dir="1" ${i === s.categories.length - 1 ? "disabled" : ""} aria-label="Turunkan ${esc(c.name)}">↓</button>
          <button class="btn sm" data-cat-edit="${i}">Ubah</button>
          <button class="btn sm danger" data-cat-rm="${i}">Hapus</button>
        </span></div>`).join("") || `<div class="empty">Belum ada kategori.</div>`}`;
    const save = (cats, msg) => run(() => Store.saveSettings({ ...Store.settings(), categories: cats }), msg);
    $("#cat-add").onclick = () => categoryForm(-1);
    document.querySelectorAll("[data-cat-adopt]").forEach((b) => (b.onclick = () =>
      save([...s.categories, { name: b.dataset.catAdopt, icon: "🍽️", image: "", spicy: false }], "Kategori ditambahkan")));
    document.querySelectorAll("[data-cat-edit]").forEach((b) => (b.onclick = () => categoryForm(+b.dataset.catEdit)));
    document.querySelectorAll("[data-cat-move]").forEach((b) => (b.onclick = () => {
      const i = +b.dataset.catMove, j = i + +b.dataset.dir;
      const cats = s.categories.slice();
      [cats[i], cats[j]] = [cats[j], cats[i]];
      save(cats, "Urutan disimpan");
    }));
    document.querySelectorAll("[data-cat-rm]").forEach((b) => (b.onclick = () => {
      const c = s.categories[+b.dataset.catRm];
      const n = count(c.name);
      const others = s.categories.filter((x) => x.name !== c.name);
      if (!n) {
        if (confirm(`Hapus kategori "${c.name}"?`)) save(others, "Kategori dihapus");
        return;
      }
      if (!others.length) return toast("Tidak bisa menghapus kategori terakhir yang masih dipakai menu.");
      // masih dipakai: pindahkan menunya dulu
      $("#modal").innerHTML = `<form class="dlg" id="cmv" role="dialog" aria-modal="true" aria-labelledby="cmv-t"><h3 id="cmv-t">Hapus "${esc(c.name)}"</h3>
        <p class="small">${n} menu masih memakai kategori ini. Pindahkan ke:</p>
        <div class="f"><label class="wide">Kategori tujuan<select name="to">${others.map((o) => `<option>${esc(o.name)}</option>`).join("")}</select></label></div>
        <footer><button type="button" class="btn" id="cancel">Batal</button><button class="btn danger">Pindahkan & hapus</button></footer></form>`;
      openModal();
      $("#cancel").onclick = closeModal;
      $("#cmv").onsubmit = (e) => {
        e.preventDefault();
        const to = new FormData(e.target).get("to");
        run(async () => { await Store.renameCategory(c.name, to); await Store.saveSettings({ ...Store.settings(), categories: others }); closeModal(); }, `Menu dipindah ke ${to}, kategori dihapus`);
      };
    }));
  }
  function categoryForm(i) {
    const s = Store.settings();
    const c = s.categories[i] || { name: "", icon: "🍽️", image: "", spicy: false };
    $("#modal").innerHTML = `<form class="dlg" id="cf" role="dialog" aria-modal="true" aria-labelledby="cf-t"><h3 id="cf-t">${i < 0 ? "Tambah" : "Ubah"} kategori</h3><div class="f">
      <label class="wide">Nama<input name="name" maxlength="30" value="${esc(c.name)}" required /></label>
      <label>Ikon (emoji)<input name="icon" maxlength="8" value="${esc(c.icon)}" /><small>Dipakai kalau tidak ada gambar.</small></label>
      <label class="chk" style="align-self:end"><input type="checkbox" name="spicy" ${c.spicy ? "checked" : ""} /> Ada pilihan level pedas</label>
      <label class="wide">Gambar kategori (opsional)<input name="image" value="${String(c.image).startsWith("data:") ? "" : esc(c.image)}" placeholder="img/menu/... atau https://..." /><input id="cat-file" type="file" accept="image/*" /><small id="cat-note">${String(c.image).startsWith("data:") ? "Memakai gambar unggahan." : ""}</small></label>
    </div><footer><button type="button" class="btn" id="cancel">Batal</button><button class="btn primary">Simpan</button></footer></form>`;
    openModal();
    let uploaded = String(c.image).startsWith("data:") ? c.image : "";
    $("#cancel").onclick = closeModal;
    $("#cat-file").onchange = (e) => J.shrinkImage(e.target.files[0], 160, "image/jpeg", (d) => {
      if (!d) return toast("Gambar tidak bisa dibaca.");
      uploaded = d;
      $("#cat-note").textContent = "Gambar baru siap disimpan.";
    });
    $("#cf").onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const name = f.get("name").trim().slice(0, 30);
      if (!name) return toast("Isi nama kategori.");
      if (s.categories.some((x, j) => j !== i && x.name.toLowerCase() === name.toLowerCase())) return toast("Nama kategori sudah dipakai.");
      const next = { name, icon: f.get("icon").trim(), image: uploaded || f.get("image").trim(), spicy: f.has("spicy") };
      const cats = s.categories.slice();
      if (i < 0) cats.push(next); else cats[i] = next;
      run(async () => {
        if (i >= 0 && c.name !== name) await Store.renameCategory(c.name, name); // menu ikut pindah nama
        await Store.saveSettings({ ...Store.settings(), categories: cats });
        closeModal();
      }, "Kategori tersimpan");
    };
  }

  /* =================================================================
     Tab Pengguna (Pemilik): kelola admin & peran (RBAC)
     ================================================================= */
  let admins = null;
  async function loadAdmins() {
    try { admins = await Store.listAdmins(); } catch (e) { admins = []; toast(e.message); }
    if (tab === "users") renderUsers();
  }
  function renderUsers() {
    if (admins === null) { $("#view").innerHTML = `<h2>Pengguna</h2><p class="sub">Memuat...</p>`; loadAdmins(); return; }
    const local = Store.authKind === "pin";
    const perms = [
      ["Melihat pesanan & mengubah status masak", "orders"], ["Tandai lunas", "orders.pay"], ["Batalkan pesanan", "orders.cancel"], ["Hapus pesanan", "orders.delete"],
      ["Ubah stok & tampil/sembunyi menu", "menu"], ["Tambah/ubah/hapus menu", "menu.edit"], ["Kategori", "categories"], ["Laporan penjualan", "reports"],
      ["Keuangan (pengeluaran, laba/rugi)", "finance"], ["Pelanggan & CRM", "customers"], ["Hapus akun pelanggan", "customers.delete"], ["QR meja", "qr"],
      ["Pengaturan", "settings"], ["Kelola pengguna", "users"]
    ];
    $("#view").innerHTML = `
      <h2>Pengguna & Hak Akses</h2>
      <p class="sub">${local ? "Mode lokal: tiap orang punya PIN sendiri. Masuk pakai PIN, peran menentukan menu yang tampil." : "Akun dibuat dulu di Supabase → Authentication → Users, lalu ditambahkan di sini dengan emailnya."}</p>
      <div class="toolbar"><span class="grow"></span><button class="btn primary" id="u-add">Tambah pengguna</button></div>
      <table class="tbl card-tbl"><thead><tr><th>Nama</th>${local ? "" : "<th>Email</th>"}<th>Peran</th><th></th></tr></thead><tbody>
        ${admins.map((a) => `<tr><td><strong>${esc(a.name)}</strong>${a.id === me.id ? ' <span class="member-tag">Kamu</span>' : ""}</td>${local ? "" : `<td>${esc(a.email)}</td>`}
          <td><span class="role-tag ${esc(a.role)}">${esc(J.ROLES[a.role] ? J.ROLES[a.role].label : a.role)}</span></td>
          <td class="num"><button class="btn sm" data-u-edit="${esc(a.id)}">Ubah</button> ${a.id !== me.id ? `<button class="btn sm danger" data-u-rm="${esc(a.id)}">Hapus</button>` : ""}</td></tr>`).join("")}
      </tbody></table>
      <section class="card">
        <h3>Hak akses per peran (RBAC)</h3>
        <div class="tbl-scroll"><table class="tbl"><thead><tr><th>Fitur</th>${Object.values(J.ROLES).map((r) => `<th class="num">${r.label}</th>`).join("")}</tr></thead><tbody>
          ${perms.map(([label, p]) => `<tr><td>${label}</td>${Object.keys(J.ROLES).map((r) => `<td class="num">${J.can(r, p) ? "✓" : "–"}</td>`).join("")}</tr>`).join("")}
        </tbody></table></div>
      </section>`;
    $("#u-add").onclick = () => userForm();
    document.querySelectorAll("[data-u-edit]").forEach((b) => (b.onclick = () => userForm(admins.find((a) => a.id === b.dataset.uEdit))));
    document.querySelectorAll("[data-u-rm]").forEach((b) => (b.onclick = () => {
      const a = admins.find((x) => x.id === b.dataset.uRm);
      if (confirm(`Hapus akses admin "${a.name}"?${local ? "" : " Akun Supabase-nya tetap ada, hanya tidak bisa masuk panel admin."}`))
        run(async () => { await Store.removeAdmin(a.id); await loadAdmins(); }, "Pengguna dihapus");
    }));
  }
  function userForm(a) {
    const local = Store.authKind === "pin";
    const isNewUser = !a;
    a = a || { name: "", role: "kasir", email: "" };
    $("#modal").innerHTML = `<form class="dlg" id="uf" role="dialog" aria-modal="true" aria-labelledby="uf-t"><h3 id="uf-t">${isNewUser ? "Tambah" : "Ubah"} pengguna</h3><div class="f">
      <label class="wide">Nama<input name="name" maxlength="40" value="${esc(a.name)}" required /></label>
      ${!local ? `<label class="wide">Email akun Supabase<input name="email" type="email" value="${esc(a.email)}" ${isNewUser ? "required" : "disabled"} /></label>` : ""}
      <label class="wide">Peran<select name="role">${Object.entries(J.ROLES).map(([k, r]) => `<option value="${k}" ${k === a.role ? "selected" : ""}>${r.label}: ${r.desc}</option>`).join("")}</select></label>
      ${local ? `<label>PIN ${isNewUser ? "" : "baru (kosongkan kalau tetap)"}<input name="pin" type="password" minlength="6" autocomplete="new-password" ${isNewUser ? "required" : ""} /></label>` : ""}
    </div><footer><button type="button" class="btn" id="cancel">Batal</button><button class="btn primary">Simpan</button></footer></form>`;
    openModal();
    $("#cancel").onclick = closeModal;
    $("#uf").onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      run(async () => {
        await Store.saveAdmin({ id: a.id, name: f.get("name"), role: f.get("role"), email: f.get("email") || a.email, pin: f.get("pin") || "" });
        closeModal();
        await loadAdmins();
        if (a.id === me.id) { me = Store.me() || me; $("#me-btn").textContent = `👤 ${me.name} · ${J.ROLES[me.role].label}`; }
      }, "Pengguna tersimpan");
    };
  }

  /* =================================================================
     Render & modal
     ================================================================= */
  Object.assign(RENDERERS, { orders: renderOrders, menu: renderMenu, categories: renderCategories, reports: renderReports, qr: renderQR, users: renderUsers, settings: renderSettings });
  function render() {
    if ($("#app").classList.contains("hidden") || !me) return;
    const t = TABS.find((x) => x.id === tab);
    if (!t || !can(t.perm)) return; // tidak boleh dibuka peran ini
    (RENDERERS[tab] || renderOrders)();
  }
  /** Render ulang kecuali admin sedang mengetik atau membuka form. */
  const FORM_TABS = ["qr", "settings", "finance"];
  function softRender() {
    updateBadge();
    if (modalOpen() || typing()) return;
    if (FORM_TABS.includes(tab)) return; // jangan buang isian form
    render();
  }
  function goTab(id) {
    const b = document.querySelector(`[data-tab="${id}"]`);
    if (b) b.click();
  }

  let lastFocus = null;
  function openModal() {
    lastFocus = document.activeElement;
    $("#modal").classList.add("open");
    const first = $("#modal input:not([disabled]), #modal select, #modal textarea");
    if (first) first.focus();
  }
  function closeModal() {
    $("#modal").classList.remove("open");
    $("#modal").innerHTML = "";
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
    if (!FORM_TABS.includes(tab)) render();
  }
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && modalOpen()) closeModal(); });
  $("#view").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (b) orderAction(b.dataset.act, b.dataset.num);
    const f = e.target.closest("[data-f]");
    if (f) { orderFilter = f.dataset.f; render(); }
    const g = e.target.closest("[data-goto]");
    if (g) goTab(g.dataset.goto);
  });

  /* Dipakai admin-erp.js (tab Keuangan & Pelanggan) */
  window.WarjoAdmin = {
    J, Store, esc, rp, $, toast, run, sum, can, openModal, closeModal, render, softRender,
    me: () => me, tab: () => tab, orders: () => orders, register: (id, fn) => { RENDERERS[id] = fn; },
    RANGES, rangeHas, periodBuckets, bucketKey, dayLabel, columnChart, compactRp, waLink
  };

  /* =================================================================
     Mulai
     ================================================================= */
  (async () => {
    try {
      await Store.init({ role: "admin" });
    } catch (e) {
      $("#login").classList.remove("hidden");
      $("#login-form").innerHTML = `${logo}<h1>Tidak bisa terhubung</h1><p class="err">${esc(e.message)}</p><button class="btn primary" type="button" onclick="location.reload()">Coba lagi</button>`;
      return;
    }
    gate();
  })();
})();
