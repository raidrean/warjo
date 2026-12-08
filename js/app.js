/* =====================================================================
   app.js: halaman pelanggan (index.html)
   Data menu, pengaturan, dan pesanan lewat window.WarjoStore (store.js).
   Yang disimpan di sini hanya preferensi pelanggan di perangkatnya.
   ===================================================================== */
(function () {
  "use strict";
  const J = window.Warjo;
  const Store = window.WarjoStore;
  const { esc, formatCurrency } = J;

  const VIEWS = ["home", "menu", "promo", "orders", "account", "favorite", "history", "cart", "checkout", "payment", "success", "tracking", "daftar", "masuk", "lupa", "sandi", "tentang", "kontak", "faq", "syarat", "privasi", "testimoni", "lacak"];
  const INFO_VIEWS = ["tentang", "kontak", "faq", "syarat", "privasi", "testimoni"];
  const AUTH_VIEWS = ["daftar", "masuk", "lupa"]; // khusus tamu
  const MEMBER_VIEWS = ["sandi"]; // khusus member
  /** Halaman yang render ulang otomatis (data menu berubah) akan menghapus isian form. */
  const FORM_VIEWS = ["daftar", "masuk", "lupa", "sandi", "account", "kontak", "testimoni", "lacak", "faq"];
  const HIDE_FLOATING_CART_ON = ["cart", "checkout", "payment", "success"];
  const IMG_FALLBACK = `onerror="this.onerror=null;this.src='img/logo-warjo.png'"`;
  const TRACK_POLL_MS = 4000;

  const LS = {
    get(key, fallback) {
      try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); } catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
    }
  };

  /* =====================================================================
     Data & state
     ===================================================================== */
  let menuData = [];
  let settings = J.mergeSettings(null);
  const getItemById = (id) => menuData.find((item) => item.id === id);
  function syncData() {
    menuData = Store.menuAll().filter((i) => i.active !== false);
    settings = Store.settings();
  }

  const persisted = LS.get("warjo_state", {}) || {};
  const state = {
    ready: false,
    currentView: "home",
    activeCategory: "all",
    searchTerm: "",
    modeChosen: !!persisted.modeChosen,
    orderMode: persisted.orderMode === "takeaway" ? "takeaway" : "dinein",
    tableNumber: persisted.tableNumber || "",
    customerName: persisted.customerName || "",
    whatsapp: persisted.whatsapp || "",
    pickupTime: persisted.pickupTime || "",
    payment: J.PAYMENT_METHODS.includes(persisted.payment) ? persisted.payment : "QRIS",
    orderNote: "",
    voucher: persisted.voucher || "",
    cart: Array.isArray(persisted.cart) ? persisted.cart : [],
    // favorit dari versi lama (sebelum ada akun); dipindah ke akun saat pertama daftar/masuk
    legacyFavorites: Array.isArray(persisted.favorites) ? persisted.favorites : [],
    current: persisted.current && persisted.current.orderNumber ? persisted.current : null,
    // akun pelanggan: null = tamu (default, tetap bisa memesan)
    customer: null,
    afterAuth: "account",
    pendingFavorite: "",
    authBusy: false,
    authNotice: "",
    resetSent: "", // email yang baru dikirimi link reset
    authEmail: "", // email yang sudah diketik (dibawa antara Masuk ↔ Lupa Password)
    recovering: false, // dibuka dari link reset password: wajib buat password baru
    memberOrders: null,
    memberOrdersError: "",
    historyFresh: false,
    ordersRefreshing: false,
    justOrdered: false,
    submitting: false,
    modal: null,
    tracked: null,
    trackedLoaded: false,
    trackTimer: null,
    lastFocus: null,
    historyRefreshing: false
  };

  function persist() {
    LS.set("warjo_state", {
      modeChosen: state.modeChosen, orderMode: state.orderMode, tableNumber: state.tableNumber, customerName: state.customerName,
      whatsapp: state.whatsapp, pickupTime: state.pickupTime, payment: state.payment, voucher: state.voucher,
      cart: state.cart, favorites: state.legacyFavorites, current: state.current
    });
  }

  const isMember = () => !!state.customer;
  const favoriteIds = () => (state.customer ? state.customer.favorites : []);
  const firstName = () => String((state.customer && state.customer.name) || "").trim().split(/\s+/)[0] || "";

  /* ----- pesanan milik perangkat ini (riwayat) ----- */
  const myOrders = () => { const l = LS.get("warjo_my_orders", []); return Array.isArray(l) ? l : []; };
  function rememberOrder(o) {
    const list = myOrders();
    const entry = {
      orderNumber: o.orderNumber, accessToken: o.accessToken, createdAt: o.createdAt, mode: o.mode, tableNumber: o.tableNumber,
      total: o.total, status: o.status, paymentStatus: o.paymentStatus, payment: o.payment, member: !!o.member,
      items: (o.items || []).map((i) => ({ id: i.id, name: i.name, qty: i.qty, extras: i.extras || [], spicy: i.spicy, note: i.note }))
    };
    const i = list.findIndex((x) => x.orderNumber === o.orderNumber);
    if (i >= 0) list[i] = { ...list[i], ...entry, missing: false };
    else list.unshift(entry);
    LS.set("warjo_my_orders", list.slice(0, 30));
  }
  const activeMyOrders = () => myOrders().filter((o) => !o.missing && J.isActiveStatus(o.status));

  const mainView = document.getElementById("main-view");
  const modalRoot = document.getElementById("modal-root");
  const toastContainer = document.getElementById("toast-container");
  const headerSearch = document.getElementById("header-search");
  const tableIndicator = document.getElementById("table-indicator");

  /* =====================================================================
     Keranjang & harga
     ===================================================================== */
  /** Sesuaikan keranjang dengan menu & stok terbaru. Mengembalikan true kalau ada yang berubah. */
  function pruneCart() {
    let changed = false;
    const used = {};
    const next = [];
    for (const e of state.cart) {
      const item = e && getItemById(e.itemId);
      if (!item || !(e.quantity > 0)) { changed = true; continue; }
      const valid = new Set(J.extrasOf(item).map((x) => x.label));
      const extras = (e.extras || []).filter((l) => valid.has(l));
      if (extras.length !== (e.extras || []).length) changed = true;
      const room = Math.max(0, item.stock - (used[e.itemId] || 0));
      const qty = Math.min(e.quantity, room);
      if (qty !== e.quantity) changed = true;
      if (qty <= 0) continue;
      used[e.itemId] = (used[e.itemId] || 0) + qty;
      next.push({ key: e.key || J.uid(), itemId: e.itemId, quantity: qty, extras, spicy: e.spicy || "Tidak Pedas", note: e.note || "" });
    }
    state.cart = next;
    return changed;
  }

  const priced = () => J.priceLines(state.cart, getItemById, settings, state.voucher);
  const getCartCount = () => state.cart.reduce((sum, e) => sum + e.quantity, 0);
  const itemQtyInCart = (itemId) => state.cart.filter((e) => e.itemId === itemId).reduce((s, e) => s + e.quantity, 0);

  function totalsHTML(totalLabel) {
    const p = priced();
    return `
      <div class="meta-row"><span>Subtotal</span><strong>${formatCurrency(p.subtotal)}</strong></div>
      ${p.promo ? `<div class="meta-row"><span>Diskon menu</span><strong>- ${formatCurrency(p.promo)}</strong></div>` : ""}
      ${p.voucher ? `<div class="meta-row"><span>Voucher ${esc(p.voucherCode)}</span><strong>- ${formatCurrency(p.voucher)}</strong></div>` : ""}
      <div class="meta-row"><span>Biaya Layanan</span><strong>${formatCurrency(p.fee)}</strong></div>
      <div class="summary-total"><span>${totalLabel}</span><span>${formatCurrency(p.total)}</span></div>`;
  }

  function priceHTML(item, unit = item.price) {
    const cut = J.discountCut(item);
    return cut
      ? `<s class="old-price">${formatCurrency(unit)}</s> ${formatCurrency(unit - cut)}`
      : formatCurrency(unit);
  }

  /** Tambah baris ke keranjang. Mengembalikan true kalau berhasil. */
  function addLine(itemId, quantity, extras = [], spicy = "Tidak Pedas", note = "", clamp = false) {
    const item = getItemById(itemId);
    if (!item || item.stock <= 0) return false;
    const valid = new Set(J.extrasOf(item).map((x) => x.label));
    extras = extras.filter((l) => valid.has(l));
    const room = item.stock - itemQtyInCart(itemId);
    if (room <= 0) return false;
    if (quantity > room) {
      if (!clamp) return false;
      quantity = room;
    }
    const sig = JSON.stringify(extras.slice().sort());
    const existing = state.cart.find((e) => e.itemId === itemId && e.spicy === spicy && e.note === note && JSON.stringify(e.extras.slice().sort()) === sig);
    if (existing) existing.quantity += quantity;
    else state.cart.push({ key: J.uid(), itemId, quantity, extras: extras.slice(), spicy, note });
    return true;
  }

  function addToCart(itemId, quantity = 1, extras = [], spicy = "Tidak Pedas", note = "") {
    const item = getItemById(itemId);
    if (!item) return false;
    if (!addLine(itemId, quantity, extras, spicy, note)) {
      showToast(item.stock <= 0 ? `${item.name} sedang habis` : `Stok ${item.name} tinggal ${item.stock}`);
      return false;
    }
    showToast(`${item.name} ditambahkan ke keranjang`);
    render();
    return true;
  }

  /** Tombol +/- di kartu menu. */
  function changeItemQty(itemId, delta) {
    const item = getItemById(itemId);
    if (!item) return;
    if (delta > 0) {
      if (itemQtyInCart(itemId) >= item.stock) return showToast(`Stok ${item.name} tinggal ${item.stock}`);
      const plain = state.cart.find((e) => e.itemId === itemId && !e.extras.length && e.spicy === "Tidak Pedas" && !e.note);
      if (plain) { plain.quantity += 1; return render(); }
      return void addToCart(itemId, 1);
    }
    const lines = state.cart.filter((e) => e.itemId === itemId);
    const last = lines[lines.length - 1];
    if (!last) return;
    last.quantity -= 1;
    if (last.quantity <= 0) state.cart = state.cart.filter((e) => e !== last);
    render();
  }

  /** Tombol +/- di halaman keranjang (per baris). */
  function changeEntryQty(key, delta) {
    const entry = state.cart.find((e) => e.key === key);
    if (!entry) return;
    const item = getItemById(entry.itemId);
    if (delta > 0 && itemQtyInCart(entry.itemId) >= item.stock) return showToast(`Stok ${item.name} tinggal ${item.stock}`);
    entry.quantity += delta;
    if (entry.quantity <= 0) state.cart = state.cart.filter((e) => e !== entry);
    render();
  }

  /* =====================================================================
     Akun pelanggan (tamu ↔ member)
     ===================================================================== */
  async function toggleFavorite(itemId) {
    if (!isMember()) {
      state.pendingFavorite = itemId;
      return openJoinPrompt("Simpan ke Favorit", "Favorit khusus member. Daftar gratis biar menu kesukaanmu tersimpan, riwayat pesanan tercatat, dan bisa pesan lagi sekali tekan.");
    }
    const before = state.customer.favorites;
    const next = before.includes(itemId) ? before.filter((id) => id !== itemId) : [...before, itemId];
    state.customer = { ...state.customer, favorites: next };
    render();
    try {
      const saved = await Store.customerUpdate({ favorites: next });
      if (state.customer && state.customer.id === saved.id) state.customer = saved;
    } catch (e) {
      if (state.customer) state.customer = { ...state.customer, favorites: before };
      render();
      showToast(e.message || "Favorit gagal disimpan.");
    }
  }

  function openJoinPrompt(title, text) {
    openModal(`
      <div class="modal-backdrop" data-dismiss="true">
        <div class="detail-modal-content join-modal" role="dialog" aria-modal="true" aria-labelledby="join-title">
          <div class="modal-header">
            <h3 id="join-title">${esc(title)}</h3>
            <button class="close-btn" data-close-modal aria-label="Tutup">✕</button>
          </div>
          <div class="modal-content">
            <p class="muted-line">${esc(text)}</p>
            <div class="join-actions">
              <button class="primary-btn" data-auth-go="daftar">Daftar Gratis</button>
              <button class="secondary-btn" data-auth-go="masuk">Sudah punya akun? Masuk</button>
            </div>
            <p class="field-help center">Tanpa akun pun kamu tetap bisa pesan sebagai tamu.</p>
          </div>
        </div>
      </div>`, "[data-auth-go]");
  }

  const lockedHTML = (emoji, title, text) => `
    <div class="empty-state locked-state">
      <div class="emoji" aria-hidden="true">${emoji}</div>
      <h3>${esc(title)}</h3>
      <p>${esc(text)}</p>
      <div class="join-actions">
        <button class="primary-btn" data-auth-go="daftar">Daftar Gratis</button>
        <button class="secondary-btn" data-auth-go="masuk">Masuk</button>
      </div>
      <p class="field-help">Tanpa akun pun kamu tetap bisa pesan & lacak pesanan sebagai tamu.</p>
    </div>`;

  /** Pindah ke halaman Daftar/Masuk dan ingat harus kembali ke mana. */
  function goAuth(kind) {
    if (!AUTH_VIEWS.includes(state.currentView)) state.afterAuth = state.currentView === "success" ? "tracking" : state.currentView;
    state.authNotice = "";
    navigate(kind);
  }

  async function submitAuth(form) {
    if (state.authBusy) return;
    const kind = form.dataset.auth;
    const data = Object.fromEntries(new FormData(form));
    const err = kind === "daftar" ? J.validateSignUp(data) : !J.validEmail(data.email) ? "Alamat email belum valid." : !data.password ? "Isi password kamu." : "";
    if (err) return showToast(err);
    const btn = form.querySelector('[type="submit"]');
    const label = btn.textContent;
    state.authBusy = true;
    btn.disabled = true;
    btn.textContent = "Memproses...";
    try {
      if (kind === "daftar") {
        const r = await Store.customerSignUp(data);
        if (r.needsConfirm) {
          state.authNotice = `Akun dibuat! Cek email ${data.email} dan klik link konfirmasinya, lalu masuk di sini.`;
          return navigate("masuk");
        }
      } else {
        await Store.customerSignIn(data);
      }
      await afterSignedIn(kind === "daftar");
    } catch (e) {
      showToast(e.message || "Gagal. Coba lagi.");
    } finally {
      state.authBusy = false;
      if (document.contains(btn)) { btn.disabled = false; btn.textContent = label; }
    }
  }

  /** Setelah daftar/masuk/reset password: isi profil, pindahkan favorit & pesanan tamu di perangkat ini ke akun.
      lead: awal pesan toast (mis. "Password baru tersimpan"). */
  async function afterSignedIn(isNew, lead) {
    state.customer = Store.customer();
    if (!state.customer) return;
    state.authNotice = "";
    state.memberOrders = null;
    state.customerName = state.customer.name || state.customerName;
    state.whatsapp = state.customer.whatsapp || state.whatsapp;

    let favNote = "";
    const extra = [...state.legacyFavorites, state.pendingFavorite].filter((id, i, a) => id && getItemById(id) && a.indexOf(id) === i && !state.customer.favorites.includes(id));
    if (extra.length) {
      try {
        state.customer = await Store.customerUpdate({ favorites: [...state.customer.favorites, ...extra] });
        const it = state.pendingFavorite && getItemById(state.pendingFavorite);
        if (it) favNote = ` ${it.name} disimpan ke favorit.`;
      } catch (e) { console.error(e); }
    }
    state.legacyFavorites = [];
    state.pendingFavorite = "";

    let claimed = 0;
    const guestOrders = myOrders().filter((o) => !o.missing && !o.member);
    try {
      claimed = await Store.claimOrders(guestOrders.map((o) => ({ orderNumber: o.orderNumber, accessToken: o.accessToken })));
      if (claimed) LS.set("warjo_my_orders", myOrders().map((o) => (guestOrders.some((g) => g.orderNumber === o.orderNumber) ? { ...o, member: true } : o)));
    } catch (e) { console.error(e); }

    persist();
    const name = firstName();
    showToast(`${lead ? `${lead}. Halo` : isNew ? "Akun berhasil dibuat" : "Selamat datang kembali"}${name ? `, ${name}` : ""}!${favNote}${claimed ? ` ${claimed} pesanan sebelumnya ikut tersimpan.` : ""}`);
    navigate(state.afterAuth && !AUTH_VIEWS.includes(state.afterAuth) ? state.afterAuth : "account");
  }

  async function saveProfile(form) {
    const data = Object.fromEntries(new FormData(form));
    const err = J.validateProfile(data);
    if (err) return showToast(err);
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      state.customer = await Store.customerUpdate({ name: data.name, whatsapp: data.whatsapp });
      state.customerName = state.customer.name;
      state.whatsapp = state.customer.whatsapp;
      persist();
      showToast("Profil disimpan.");
      render();
    } catch (e) {
      showToast(e.message || "Profil gagal disimpan.");
    } finally {
      if (document.contains(btn)) btn.disabled = false;
    }
  }

  /** Jalankan aksi form dengan tombol "Memproses..." dan cegah klik ganda. */
  async function withBusyForm(form, fn) {
    if (state.authBusy) return;
    const btn = form.querySelector('[type="submit"]');
    const label = btn.textContent;
    state.authBusy = true;
    btn.disabled = true;
    btn.textContent = "Memproses...";
    try {
      await fn();
    } catch (e) {
      showToast(e.message || "Gagal. Coba lagi.");
    } finally {
      state.authBusy = false;
      if (document.contains(btn)) { btn.disabled = false; btn.textContent = label; }
    }
  }

  /** Lupa password. Supabase: kirim link ke email. Mode lokal (demo): cocokkan email + WhatsApp lalu langsung ganti. */
  function submitForgot(form) {
    const data = Object.fromEntries(new FormData(form));
    if (Store.resetByEmail) {
      if (!J.validEmail(data.email)) return showToast("Alamat email belum valid.");
      return withBusyForm(form, async () => {
        await Store.customerResetRequest(data.email);
        state.resetSent = String(data.email).trim();
        render();
      });
    }
    return withBusyForm(form, async () => {
      await Store.customerResetPassword(data);
      await afterSignedIn(false, "Password berhasil diganti");
    });
  }

  /** Ganti password (member), termasuk setelah membuka link reset dari email. */
  function submitPassword(form) {
    const data = Object.fromEntries(new FormData(form));
    const err = J.validateNewPassword(data);
    if (err) return showToast(err);
    return withBusyForm(form, async () => {
      await Store.customerChangePassword(data);
      if (state.recovering) {
        state.recovering = false;
        return afterSignedIn(false, "Password baru tersimpan");
      }
      showToast("Password berhasil diganti.");
      navigate("account");
    });
  }

  async function signOut() {
    try { await Store.customerSignOut(); } catch (e) { console.error(e); }
    state.customer = null;
    state.memberOrders = null;
    state.customerName = "";
    state.whatsapp = "";
    // pesanan milik akun tidak ditampilkan lagi di perangkat ini (mis. HP dipinjam orang lain)
    const keep = myOrders().filter((o) => !o.member);
    LS.set("warjo_my_orders", keep);
    if (state.current && !keep.some((o) => o.orderNumber === state.current.orderNumber)) { state.current = null; state.tracked = null; }
    persist();
    showToast("Kamu sudah keluar. Tetap bisa pesan sebagai tamu.");
    if (state.currentView === "account") render(); else navigate("account");
  }

  /* =====================================================================
     Toast
     ===================================================================== */
  function showToast(message) {
    const el = document.createElement("div");
    el.className = "toast show";
    el.setAttribute("role", "status");
    el.textContent = message;
    toastContainer.replaceChildren(el);
    clearTimeout(showToast.timeoutId);
    showToast.timeoutId = setTimeout(() => toastContainer.replaceChildren(), 3200);
  }

  /* =====================================================================
     Navigasi (hash routing supaya tombol Back berfungsi)
     ===================================================================== */
  function viewFromHash() {
    const v = location.hash.replace(/^#\/?/, "");
    return VIEWS.includes(v) ? v : "home";
  }
  function navigate(view) {
    if (!VIEWS.includes(view)) view = "home";
    if (location.hash === `#${view}`) applyView(view);
    else location.hash = view;
  }
  function navHighlight(view) {
    if (["favorite", "history", ...AUTH_VIEWS, ...MEMBER_VIEWS, ...INFO_VIEWS].includes(view)) return "account";
    if (view === "lacak") return "orders";
    if (["checkout", "payment", "success", "tracking"].includes(view)) return "orders";
    return view;
  }
  function applyView(view) {
    if (!state.ready) return;
    if (pruneCart()) showToast("Stok atau menu berubah, keranjang sudah disesuaikan.");
    if ((view === "checkout" || view === "payment") && !state.cart.length) view = "cart";
    if (view === "success" && !state.justOrdered) view = "home";
    if (AUTH_VIEWS.includes(view) && isMember()) view = "account";
    if (MEMBER_VIEWS.includes(view) && !isMember()) view = "masuk";
    if (view !== "sandi") state.recovering = false;
    if (view !== "lupa") state.resetSent = "";
    if (!AUTH_VIEWS.includes(view)) { state.pendingFavorite = ""; state.authNotice = ""; }
    if (view === "history") state.historyFresh = false;
    if (view === "testimoni" && state.currentView !== "testimoni") reviews = null; // ambil ulasan terbaru tiap kali dibuka
    if (location.hash !== `#${view}` && !(view === "home" && !location.hash)) history.replaceState(null, "", `#${view}`);
    stopTrackingPoll();
    closeModal(false);
    state.currentView = view;
    const hl = navHighlight(view);
    document.querySelectorAll("[data-nav]").forEach((btn) => {
      const on = btn.dataset.view === hl;
      btn.classList.toggle("active", on);
      if (on) btn.setAttribute("aria-current", "page"); else btn.removeAttribute("aria-current");
    });
    window.scrollTo(0, 0);
    if (view === "tracking") { state.trackedLoaded = false; startTrackingPoll(); }
    render();
    if (!state.modeChosen && view === "home") openOrderModeModal();
  }
  window.addEventListener("hashchange", () => applyView(viewFromHash()));

  /* =====================================================================
     Header
     ===================================================================== */
  function renderHeader() {
    if (document.activeElement !== headerSearch) headerSearch.value = state.searchTerm;
    let label = "";
    if (state.orderMode === "dinein" && state.tableNumber) label = `Meja ${state.tableNumber}`;
    else if (state.orderMode === "takeaway" && state.modeChosen) label = "Bawa pulang";
    tableIndicator.textContent = label;
    tableIndicator.classList.toggle("hidden", !label);
    tableIndicator.setAttribute("aria-label", label ? `${label}. Ganti mode pemesanan` : "Pilih mode pemesanan");
    applyBranding();
  }

  /** Logo & favicon dari admin → Pengaturan (kosong = logo bawaan). */
  let brandApplied = null;
  function applyBranding() {
    const logo = settings.logo || "img/logo-warjo.png";
    if (brandApplied === logo) return;
    brandApplied = logo;
    document.querySelectorAll(".brand-logo, .modal-brand-logo").forEach((img) => { img.src = logo; });
    const brandName = settings.business.name || "Warjo";
    document.querySelectorAll(".brand-logo").forEach((img) => { img.alt = brandName; });
    if (settings.logo) {
      document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((l) => { l.href = settings.logo; });
    }
  }

  function getTimeGreeting() {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 11) return "Selamat Pagi";
    if (hour >= 11 && hour < 15) return "Selamat Siang";
    if (hour >= 15 && hour < 18) return "Selamat Sore";
    return "Selamat Malam";
  }
  const isOpenNow = () => J.isOpenMinute(settings, J.minuteOfDay());
  const closedNotice = () => (isOpenNow() ? "" : `
    <div class="notice" role="status"><strong>Warjo sedang tutup.</strong> ${esc(J.hoursLabel(settings))}. Kamu tetap bisa lihat-lihat menu.</div>`);

  /* =====================================================================
     Filter & kartu menu
     ===================================================================== */
  function renderCategoryChips() {
    // urutan, ikon, dan gambar kategori diatur di admin → Kategori
    const used = new Set(menuData.map((i) => i.category));
    const categories = [
      { key: "all", label: "Semua Menu", icon: "🍽️" },
      { key: "best-seller", label: "Best Seller", icon: "↗" },
      ...settings.categories.filter((c) => used.has(c.name)).map((c) => ({ key: c.name, label: c.name, icon: c.icon, image: c.image }))
    ];
    [...used].filter((c) => c && !categories.some((x) => x.key === c)).forEach((c) => categories.push({ key: c, label: c, icon: "🍽️" }));
    if (!categories.some((c) => c.key === state.activeCategory)) state.activeCategory = "all";
    return categories.map((c) => {
      const on = state.activeCategory === c.key;
      const pic = c.image ? `<img class="cat-pic" src="${esc(c.image)}" alt="" />` : c.icon ? `<span class="cat-pic" aria-hidden="true">${esc(c.icon)}</span>` : "";
      return `<button class="category-pill ${on ? "active" : ""}" data-category="${esc(c.key)}" aria-pressed="${on}">${pic}${esc(c.label)}</button>`;
    }).join("");
  }

  function getFilteredMenu() {
    const search = state.searchTerm.trim().toLowerCase();
    return menuData.filter((item) => {
      const matchingCategory = state.activeCategory === "all" ||
        (state.activeCategory === "best-seller" && item.badge === "Terlaris") ||
        item.category === state.activeCategory;
      const searchMatch = !search || [item.name, item.category, item.description, ...(item.tags || [])].join(" ").toLowerCase().includes(search);
      return matchingCategory && searchMatch;
    });
  }

  function renderCard(item) {
    const qty = itemQtyInCart(item.id);
    const favorite = favoriteIds().includes(item.id);
    const disc = J.discountActive(item);
    const out = item.stock <= 0;
    const lowStock = !out && item.stock <= 5;

    return `
      <article class="menu-card">
        <div class="menu-image-wrap">
          <button class="menu-image-btn" data-open-item="${esc(item.id)}" aria-label="Lihat detail ${esc(item.name)}" ${out ? "disabled" : ""}>
            <img src="${esc(item.image)}" alt="" loading="lazy" ${IMG_FALLBACK} />
          </button>
          ${out ? '<div class="card-status out-of-stock">HABIS</div>' : ""}
          <button class="favorite-btn ${favorite ? "active" : ""}" data-favorite="${esc(item.id)}" aria-pressed="${favorite}" aria-label="${favorite ? "Hapus dari" : "Simpan ke"} favorit: ${esc(item.name)}">❤</button>
        </div>
        <div class="menu-card-body">
          <div class="menu-meta">
            <h3 class="menu-title">${esc(item.name)}</h3>
            <span class="price">${priceHTML(item)}</span>
          </div>
          <div class="badges">
            ${item.badge ? `<span class="badge best-seller">🔥 ${esc(item.badge)}</span>` : ""}
            ${disc ? `<span class="badge promo">⚡ Diskon ${item.discountPercent}%</span>` : ""}
            ${lowStock ? `<span class="badge">Sisa ${item.stock}</span>` : ""}
          </div>
          <div class="menu-card-footer">
            ${out ? '<button class="hold-btn" disabled>Habis</button>' : qty > 0 ? `
              <div class="qty-controls">
                <button class="qty-btn" data-qty="decrease" data-item-id="${esc(item.id)}" aria-label="Kurangi ${esc(item.name)}">−</button>
                <span class="qty-value" aria-label="Jumlah di keranjang">${qty}</span>
                <button class="qty-btn" data-qty="increase" data-item-id="${esc(item.id)}" aria-label="Tambah ${esc(item.name)}">+</button>
              </div>
            ` : `<button class="add-btn" data-open-item="${esc(item.id)}" aria-label="Tambah ${esc(item.name)}">+</button>`}
          </div>
        </div>
      </article>`;
  }

  const gridHTML = (list) => (list.length ? list.map(renderCard).join("") : renderEmptyState("menu"));

  function renderEmptyState(type) {
    const states = {
      menu: ["🔍", "Menu tidak ditemukan", "Coba kata kunci lain seperti nasi, minuman, atau mie.", false],
      history: ["🧾", "Belum ada riwayat pesanan", "Pesanan yang kamu buat saat masuk ke akun akan muncul di sini.", true],
      tracking: ["📦", "Belum ada pesanan aktif", "Pesan dulu, nanti statusnya bisa dilacak di sini.", true],
      favorite: ["❤️", "Belum ada menu favorit", "Tekan ❤ di kartu menu untuk menyimpannya di sini.", true]
    };
    const [emoji, title, text, cta] = states[type] || states.favorite;
    return `
      <div class="empty-state">
        <div class="emoji" aria-hidden="true">${emoji}</div>
        <h3>${title}</h3>
        <p>${text}</p>
        ${cta ? '<button class="primary-btn" data-view="menu">Lihat Menu</button>' : ""}
      </div>`;
  }

  /* =====================================================================
     Halaman
     ===================================================================== */
  const bestPromo = () => menuData.filter((i) => J.discountActive(i) && i.stock > 0).sort((a, b) => b.discountPercent - a.discountPercent)[0];

  function renderHome() {
    const promo = bestPromo();
    mainView.innerHTML = `
      <div class="page home-page">
        <section class="home-intro">
          <h1>${getTimeGreeting()}${firstName() ? `, ${esc(firstName())}!` : ","} Mau Pesan Apa?</h1>
        </section>
        ${closedNotice()}
        <section class="feature-grid">
          <article class="feature-card dark">
            <div class="feature-copy">
              <span class="feature-kicker">JAM BUKA</span>
              <h2>${esc(J.hoursText(settings))}</h2>
            </div>
          </article>
          ${promo ? `
          <button class="feature-card light" data-view="promo" aria-label="Lihat promo diskon ${esc(promo.name)}">
            <span class="feature-copy">
              <span class="feature-kicker">PROMO DISKON ${esc(promo.name.toUpperCase())}</span>
              <span class="feature-big">${promo.discountPercent}%</span>
            </span>
          </button>` : ""}
        </section>

        <section class="home-filters">
          <div class="category-row">${renderCategoryChips()}</div>
        </section>

        <section class="full-section">
          <div class="grid-menu">${gridHTML(getFilteredMenu())}</div>
        </section>
      </div>`;
  }

  function renderMenu() {
    mainView.innerHTML = `
      <div class="page">
        <section class="full-section">
          <div class="section-head"><h2>Semua Menu</h2></div>
          <label class="search-box">
            <span aria-hidden="true">🔍</span>
            <input id="search-input-menu" type="search" value="${esc(state.searchTerm)}" placeholder="Cari makanan atau minuman..." aria-label="Cari menu" />
          </label>
          <div class="category-row">${renderCategoryChips()}</div>
          <div class="grid-menu">${gridHTML(getFilteredMenu())}</div>
        </section>
      </div>`;
  }

  function renderPromo() {
    const deals = menuData.filter((i) => J.discountActive(i)).sort((a, b) => b.discountPercent - a.discountPercent);
    const vouchers = Object.entries(settings.vouchers || {}).filter(([, v]) => v && v.active !== false && Number(v.flat) > 0);
    const dateText = (d) => new Date(`${d}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });

    mainView.innerHTML = `
      <div class="page">
        <section class="summary-card">
          <h3>🔥 Promo Hari Ini</h3>
          ${deals.length ? `<div class="promo-list">${deals.map((item) => `
            <div class="promo-card">
              <div class="promo-media">
                <img class="promo-thumb" src="${esc(item.image)}" alt="" ${IMG_FALLBACK} />
                <div>
                  <h3>${esc(item.name)}</h3>
                  <h4>Diskon ${item.discountPercent}%</h4>
                  <div class="promo-price">
                    <span class="old-price">${formatCurrency(item.price)}</span>
                    <span class="price-tag">${formatCurrency(item.price - J.discountCut(item))}</span>
                  </div>
                  ${item.discountUntil ? `<p class="muted-line">Berlaku sampai ${dateText(item.discountUntil)}</p>` : ""}
                  <div class="hero-actions">
                    ${item.stock > 0 ? `<button class="primary-btn" data-open-item="${esc(item.id)}">Pesan Sekarang</button>` : `<button class="hold-btn" disabled>Habis</button>`}
                  </div>
                </div>
              </div>
            </div>`).join("")}</div>` : `<p class="muted-line">Belum ada promo aktif saat ini. Cek lagi nanti ya!</p>`}
        </section>

        <section class="summary-card">
          <h3>🎟️ Voucher</h3>
          ${vouchers.length ? vouchers.map(([code, v]) => `
            <div class="meta-row"><span><strong>${esc(code)}</strong></span><span>${esc(v.label || `Potongan ${formatCurrency(v.flat)}`)}</span></div>`).join("") : '<p class="muted-line">Belum ada voucher.</p>'}
          ${vouchers.length ? '<p class="muted-line">Masukkan kode di halaman Checkout.</p>' : ""}
        </section>
      </div>`;
  }

  /* ----- form mode pesanan (dipakai di halaman Pesanan & Checkout) ----- */
  function orderFieldsHTML() {
    const dine = state.orderMode === "dinein";
    const tables = Array.from({ length: settings.tableCount }, (_, i) => String(i + 1));
    const earliest = J.minutesToHHMM(Math.min(1439, J.minuteOfDay() + settings.minPickupMinutes));
    return `
      <div class="mode-grid" role="group" aria-label="Mode pemesanan">
        <button class="mode-btn ${dine ? "active" : ""}" data-order-mode="dinein" aria-pressed="${dine}">
          <span aria-hidden="true">🍽️</span><strong>Makan di Tempat</strong><small>Diantar ke meja</small>
        </button>
        <button class="mode-btn ${!dine ? "active" : ""}" data-order-mode="takeaway" aria-pressed="${!dine}">
          <span aria-hidden="true">🥡</span><strong>Bawa Pulang</strong><small>Ambil sendiri</small>
        </button>
      </div>
      <div class="field-group">
        ${dine ? `
          <label>
            <span>Nomor Meja</span>
            <select id="table-number-input">
              <option value="">Pilih Meja</option>
              ${tables.map((n) => `<option value="${n}" ${n === String(state.tableNumber) ? "selected" : ""}>Meja ${n}</option>`).join("")}
            </select>
          </label>
          <label>
            <span>Nama (opsional)</span>
            <input id="customer-name-input" type="text" autocomplete="name" maxlength="60" value="${esc(state.customerName)}" placeholder="Nama kamu" />
          </label>
        ` : `
          <label>
            <span>Nama</span>
            <input id="customer-name-input" type="text" autocomplete="name" maxlength="60" value="${esc(state.customerName)}" placeholder="Nama kamu" />
          </label>
          <label>
            <span>Nomor WhatsApp</span>
            <input id="customer-whatsapp-input" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" value="${esc(state.whatsapp)}" placeholder="08123456789" />
            <small class="field-help">Kami kabari lewat WhatsApp saat pesanan siap diambil.</small>
          </label>
          <label>
            <span>Jam pengambilan</span>
            <input id="pickup-time-input" type="time" min="${earliest}" value="${esc(state.pickupTime)}" />
            <small class="field-help">Paling cepat ${earliest} (${settings.minPickupMinutes} menit dari sekarang). ${esc(J.hoursLabel(settings))}.</small>
          </label>
        `}
      </div>`;
  }

  function activeOrdersHTML() {
    const list = activeMyOrders();
    if (!list.length) return "";
    return `
      <section class="summary-card">
        <h3>Pesanan Aktif</h3>
        <div class="history-items">
          ${list.map((o) => `
            <div class="history-item">
              <div class="meta">
                <strong>#${esc(o.orderNumber)}</strong>
                <small>${esc(J.statusLabel(o))} · ${esc(J.PAYMENT_LABELS[o.paymentStatus] || "")}</small>
              </div>
              <button class="small-btn" data-track="${esc(o.orderNumber)}">Lacak</button>
            </div>`).join("")}
        </div>
      </section>`;
  }

  function renderOrders() {
    // perbarui status "Pesanan Aktif" (tamu maupun member) paling sering tiap 10 detik
    if (activeMyOrders().length && !state.ordersRefreshing && Date.now() - (state.ordersRefreshedAt || 0) > 10000) {
      state.ordersRefreshing = true;
      refreshMyOrders().then((changed) => {
        state.ordersRefreshing = false;
        state.ordersRefreshedAt = Date.now();
        if (changed && state.currentView === "orders") softRender();
        else updateCartBadges();
      });
    }
    mainView.innerHTML = `
      <div class="page">
        ${activeOrdersHTML()}
        <section class="summary-card">
          <h3>Pesanan Saya</h3>
          <div class="order-mode-box">
            ${orderFieldsHTML()}
            <div class="hero-actions">
              <button class="primary-btn" data-view="cart">Lanjut ke Keranjang</button>
            </div>
          </div>
        </section>
        <p class="center-note"><button class="link-btn" data-view="lacak">📦 Lacak pesanan dengan nomor pesanan</button></p>
      </div>`;
  }

  const LOCK = '<small class="lock-tag">🔒 Member</small>';

  function renderAccount() {
    if (!isMember()) {
      mainView.innerHTML = `
        <div class="page">
          <section class="account-box guest-card">
            <div class="profile-head">
              <span class="avatar" aria-hidden="true">👤</span>
              <div>
                <h3>Kamu pesan sebagai Tamu</h3>
                <p class="field-help">Tanpa daftar pun kamu bisa pesan, bayar, dan lacak pesanan. Daftar gratis untuk membuka fitur akun:</p>
              </div>
            </div>
            <ul class="perk-list">
              <li><span aria-hidden="true">❤️</span> Simpan menu favorit</li>
              <li><span aria-hidden="true">🧾</span> Riwayat pesanan & Pesan Lagi sekali tekan</li>
              <li><span aria-hidden="true">📇</span> Nama & WhatsApp terisi otomatis saat checkout</li>
              <li><span aria-hidden="true">⭐</span> Poin hadiah (segera hadir)</li>
            </ul>
            <div class="join-actions">
              <button class="primary-btn" data-auth-go="daftar">Daftar Gratis</button>
              <button class="secondary-btn" data-auth-go="masuk">Masuk</button>
            </div>
          </section>

          <section class="account-box">
            <h3>Menu</h3>
            <div class="account-list">
              <button class="account-item" data-view="promo"><span class="icon" aria-hidden="true">🎟️</span><span>Promo & Voucher</span></button>
              <button class="account-item" data-open-mode><span class="icon" aria-hidden="true">🍽️</span><span>Ganti Mode / Nomor Meja</span></button>
              <button class="account-item locked" data-view="favorite"><span class="icon" aria-hidden="true">❤️</span><span>Favorit ${LOCK}</span></button>
              <button class="account-item locked" data-view="history"><span class="icon" aria-hidden="true">🧾</span><span>Riwayat Pesanan ${LOCK}</span></button>
              <button class="account-item locked" data-auth-go="daftar"><span class="icon" aria-hidden="true">⭐</span><span>Poin Hadiah ${LOCK}</span></button>
            </div>
          </section>
          ${infoMenuHTML()}
        </div>`;
      return;
    }

    const c = state.customer;
    mainView.innerHTML = `
      <div class="page">
        <section class="account-box">
          <div class="profile-head">
            <span class="avatar" aria-hidden="true">${esc((c.name || c.email || "?").trim().charAt(0).toUpperCase())}</span>
            <div>
              <h3>${esc(c.name || "Member Warjo")}</h3>
              <p class="field-help">${esc(c.email)} · <span class="member-pill">Member</span></p>
            </div>
          </div>
          <form id="profile-form" class="field-group" novalidate>
            <label><span>Nama</span><input name="name" type="text" autocomplete="name" maxlength="60" value="${esc(c.name)}" placeholder="Nama kamu" /></label>
            <label><span>Nomor WhatsApp</span><input name="whatsapp" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" value="${esc(c.whatsapp)}" placeholder="08123456789" /></label>
            <small class="field-help">Dipakai otomatis saat checkout.</small>
            <button class="primary-btn" type="submit">Simpan Profil</button>
          </form>
        </section>

        <section class="account-box">
          <h3>Menu Akun</h3>
          <div class="account-list">
            <button class="account-item" data-view="favorite"><span class="icon" aria-hidden="true">❤️</span><span>Favorit${c.favorites.length ? ` <small class="soon">${c.favorites.length}</small>` : ""}</span></button>
            <button class="account-item" data-view="history"><span class="icon" aria-hidden="true">🧾</span><span>Riwayat Pesanan</span></button>
            <button class="account-item" data-view="sandi"><span class="icon" aria-hidden="true">🔑</span><span>Ganti Password</span></button>
            <button class="account-item" data-view="promo"><span class="icon" aria-hidden="true">🎟️</span><span>Promo & Voucher</span></button>
            <button class="account-item" data-open-mode><span class="icon" aria-hidden="true">🍽️</span><span>Ganti Mode / Nomor Meja</span></button>
            <button class="account-item" data-soon="Poin Hadiah"><span class="icon" aria-hidden="true">⭐</span><span>Poin Hadiah <small class="soon">segera hadir</small></span></button>
            <button class="account-item danger" data-signout><span class="icon" aria-hidden="true">🚪</span><span>Keluar</span></button>
          </div>
        </section>

        <section class="account-box">
          <h3>Notifikasi</h3>
          <div class="pref-list">
            <label class="pref"><input type="checkbox" data-pref="waStatus" ${c.prefs && c.prefs.waStatus ? "checked" : ""} />
              <span><strong>Kabar status pesanan via WhatsApp</strong><small>Kasir boleh menghubungi WhatsApp-mu soal pesanan (mis. menu habis atau pesanan siap diambil).</small></span></label>
            <label class="pref"><input type="checkbox" data-pref="promo" ${c.prefs && c.prefs.promo ? "checked" : ""} />
              <span><strong>Info promo via WhatsApp</strong><small>Sesekali dapat info diskon & menu baru. Bisa dimatikan kapan saja.</small></span></label>
          </div>
        </section>
        ${infoMenuHTML()}
      </div>`;
  }

  function infoMenuHTML() {
    return `<section class="account-box">
      <h3>Informasi & Bantuan</h3>
      <div class="account-list">
        <button class="account-item" data-view="lacak"><span class="icon" aria-hidden="true">📦</span><span>Lacak Pesanan</span></button>
        <button class="account-item" data-view="testimoni"><span class="icon" aria-hidden="true">⭐</span><span>Testimoni Pelanggan</span></button>
        <button class="account-item" data-view="faq"><span class="icon" aria-hidden="true">❓</span><span>FAQ / Pertanyaan Umum</span></button>
        <button class="account-item" data-view="kontak"><span class="icon" aria-hidden="true">✉️</span><span>Kontak Kami</span></button>
        <button class="account-item" data-view="tentang"><span class="icon" aria-hidden="true">🏠</span><span>Tentang ${esc(settings.business.name || "Warjo")}</span></button>
        <button class="account-item" data-view="syarat"><span class="icon" aria-hidden="true">📄</span><span>Syarat & Ketentuan</span></button>
        <button class="account-item" data-view="privasi"><span class="icon" aria-hidden="true">🔒</span><span>Kebijakan Privasi</span></button>
      </div>
    </section>`;
  }

  async function savePref(key, on, input) {
    if (!isMember()) return;
    const before = state.customer.prefs || J.normPrefs(null);
    const next = { ...before, [key]: on };
    input.disabled = true;
    try {
      const saved = await Store.customerUpdate({ prefs: next });
      if (state.customer && state.customer.id === saved.id) state.customer = saved;
      showToast(key === "promo" ? (on ? "Info promo dinyalakan." : "Info promo dimatikan.") : (on ? "Kabar status via WhatsApp dinyalakan." : "Kabar status via WhatsApp dimatikan."));
    } catch (e) {
      input.checked = !on;
      showToast(e.message || "Pengaturan gagal disimpan.");
    } finally {
      if (document.contains(input)) input.disabled = false;
    }
  }

  function renderAuth(kind) {
    const reg = kind === "daftar";
    const back = ["favorite", "history"].includes(state.afterAuth) ? "account" : state.afterAuth || "home";
    mainView.innerHTML = `
      <div class="page auth-page">
        <section class="account-box auth-card">
          <div class="auth-tabs">
            <button class="${reg ? "active" : ""}" data-auth-tab="daftar" aria-pressed="${reg}">Daftar</button>
            <button class="${!reg ? "active" : ""}" data-auth-tab="masuk" aria-pressed="${!reg}">Masuk</button>
          </div>
          <h3>${reg ? "Buat Akun Warjo" : "Masuk ke Akun"}</h3>
          <p class="field-help">${reg ? "Gratis. Simpan favorit, lihat riwayat pesanan, dan pesan lagi lebih cepat." : "Pakai email dan password yang kamu daftarkan."}</p>
          ${state.authNotice ? `<div class="notice" role="status">${esc(state.authNotice)}</div>` : ""}
          <form id="auth-form" class="field-group" data-auth="${kind}" novalidate>
            ${reg ? `
            <label><span>Nama</span><input name="name" type="text" autocomplete="name" maxlength="60" value="${esc(state.customerName)}" placeholder="Nama kamu" /></label>
            <label><span>Nomor WhatsApp</span><input name="whatsapp" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" value="${esc(state.whatsapp)}" placeholder="08123456789" /></label>` : ""}
            <label><span>Email</span><input name="email" type="email" autocomplete="email" maxlength="120" value="${esc(state.authEmail)}" placeholder="nama@email.com" /></label>
            <label><span>Password</span><input name="password" type="password" autocomplete="${reg ? "new-password" : "current-password"}" maxlength="72" placeholder="${reg ? "Minimal 6 karakter" : "Password kamu"}" /></label>
            ${reg ? "" : `<button class="link-btn forgot-link" type="button" data-forgot>Lupa password?</button>`}
            <button class="primary-btn wide" type="submit">${reg ? "Daftar" : "Masuk"}</button>
          </form>
          <button class="link-btn" data-view="${esc(back)}">Nanti saja, lanjut sebagai tamu</button>
        </section>
      </div>`;
  }

  const pwFields = (label) => `
    <label><span>${label}</span><input name="password" type="password" autocomplete="new-password" maxlength="72" placeholder="Minimal 6 karakter" /></label>
    <label><span>Ulangi password baru</span><input name="confirm" type="password" autocomplete="new-password" maxlength="72" placeholder="Ketik sekali lagi" /></label>`;

  function renderForgot() {
    let body;
    if (state.resetSent) {
      body = `
        <div class="notice" role="status">Kalau <strong>${esc(state.resetSent)}</strong> terdaftar, link untuk membuat password baru sudah kami kirim. Cek kotak masuk dan folder Spam. Link hanya berlaku sebentar dan sekali pakai.</div>
        <button class="primary-btn wide" data-auth-tab="masuk">Kembali ke Masuk</button>
        <button class="link-btn" data-forgot-again>Kirim ke email lain</button>`;
    } else if (Store.resetByEmail) {
      body = `
        <p class="field-help">Masukkan email akun kamu. Kami kirim link untuk membuat password baru.</p>
        <form id="forgot-form" class="field-group" novalidate>
          <label><span>Email</span><input name="email" type="email" autocomplete="email" maxlength="120" value="${esc(state.authEmail)}" placeholder="nama@email.com" /></label>
          <button class="primary-btn wide" type="submit">Kirim Link Reset</button>
        </form>`;
    } else {
      body = `
        <p class="field-help">Mode demo (tanpa server email): buktikan ini akun kamu dengan nomor WhatsApp yang didaftarkan, lalu buat password baru.</p>
        <form id="forgot-form" class="field-group" novalidate>
          <label><span>Email</span><input name="email" type="email" autocomplete="email" maxlength="120" value="${esc(state.authEmail)}" placeholder="nama@email.com" /></label>
          <label><span>Nomor WhatsApp terdaftar</span><input name="whatsapp" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="08123456789" /></label>
          ${pwFields("Password baru")}
          <button class="primary-btn wide" type="submit">Ganti Password & Masuk</button>
        </form>`;
    }
    mainView.innerHTML = `
      <div class="page auth-page">
        <section class="account-box auth-card">
          <h3>Lupa Password</h3>
          ${body}
          ${state.resetSent ? "" : `<button class="link-btn" data-auth-tab="masuk">Ingat password? Masuk</button>`}
        </section>
      </div>`;
  }

  function renderPassword() {
    const c = state.customer;
    mainView.innerHTML = `
      <div class="page auth-page">
        <section class="account-box auth-card">
          <h3>${state.recovering ? "Buat Password Baru" : "Ganti Password"}</h3>
          <p class="field-help">${state.recovering
            ? `Kamu membuka link reset untuk <strong>${esc(c.email)}</strong>. Buat password baru supaya bisa masuk lagi nanti.`
            : `Akun: ${esc(c.email)}. Setelah diganti, pakai password baru saat masuk berikutnya.`}</p>
          <form id="password-form" class="field-group" novalidate>
            ${pwFields("Password baru")}
            <button class="primary-btn wide" type="submit">Simpan Password</button>
          </form>
          ${state.recovering ? "" : `<button class="link-btn" data-view="account">Batal</button>`}
        </section>
      </div>`;
  }

  function renderFavorite() {
    if (!isMember()) {
      mainView.innerHTML = `<div class="page">${lockedHTML("❤️", "Favorit khusus member", "Daftar atau masuk untuk menyimpan menu kesukaanmu di sini.")}</div>`;
      return;
    }
    const favItems = menuData.filter((item) => favoriteIds().includes(item.id));
    mainView.innerHTML = `
      <div class="page">
        ${favItems.length ? `
          <section class="fav-card">
            <h3>Favorit Saya</h3>
            <div class="favorite-list">
              ${favItems.map((item) => `
                <div class="favorite-item">
                  <div class="meta">
                    <strong>${esc(item.name)}</strong>
                    <small>${priceHTML(item)}</small>
                  </div>
                  <div class="fav-actions">
                    <button class="small-btn ghost-btn" data-favorite="${esc(item.id)}" aria-label="Hapus ${esc(item.name)} dari favorit">Hapus</button>
                    ${item.stock > 0 ? `<button class="small-btn" data-open-item="${esc(item.id)}">Tambah</button>` : `<button class="small-btn" disabled>Habis</button>`}
                  </div>
                </div>`).join("")}
            </div>
          </section>` : renderEmptyState("favorite")}
      </div>`;
  }

  /* ----- riwayat ----- */
  const dateTime = (ms) => new Date(ms).toLocaleString("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

  /** Ambil status terbaru untuk pesanan yang belum final. */
  async function refreshMyOrders() {
    const recent = Date.now() - 3 * 864e5;
    const stale = myOrders().filter((o) => !o.missing && o.createdAt > recent && (J.isActiveStatus(o.status) || o.paymentStatus !== "paid"));
    let changed = false;
    await Promise.all(stale.map(async (o) => {
      try {
        const fresh = await Store.getOrder(o.orderNumber, o.accessToken);
        if (!fresh) {
          const list = myOrders();
          const e = list.find((x) => x.orderNumber === o.orderNumber);
          if (e) { e.missing = true; LS.set("warjo_my_orders", list); changed = true; }
        } else if (fresh.status !== o.status || fresh.paymentStatus !== o.paymentStatus) {
          rememberOrder(fresh);
          changed = true;
        }
      } catch (e) { /* offline: biarkan status terakhir */ }
    }));
    return changed;
  }

  async function loadMemberOrders() {
    if (state.historyRefreshing || !isMember()) return;
    state.historyRefreshing = true;
    const before = JSON.stringify(state.memberOrders);
    try {
      state.memberOrders = await Store.customerOrders();
      state.memberOrdersError = "";
    } catch (e) {
      if (state.memberOrders === null) state.memberOrders = [];
      state.memberOrdersError = e.message || "Riwayat belum bisa dimuat.";
    }
    state.historyRefreshing = false;
    state.historyFresh = true;
    if (state.currentView === "history" && JSON.stringify(state.memberOrders) !== before) renderHistory();
  }

  function renderHistory() {
    if (!isMember()) {
      mainView.innerHTML = `<div class="page">${lockedHTML("🧾", "Riwayat pesanan khusus member", "Daftar atau masuk untuk melihat semua pesananmu dan pesan lagi dengan sekali tekan.")}</div>`;
      return;
    }
    if (!state.historyFresh) loadMemberOrders();
    if (state.memberOrders === null) {
      mainView.innerHTML = `<div class="page"><div class="empty-state"><p>Memuat riwayat pesanan...</p></div></div>`;
      return;
    }
    const list = state.memberOrders;
    mainView.innerHTML = `
      <div class="page">
        ${state.memberOrdersError ? `<div class="notice danger" role="status">${esc(state.memberOrdersError)}</div>` : ""}
        ${list.length ? `
        <section class="history-card">
          <h3>Riwayat Pesanan</h3>
          <div class="history-items">
            ${list.map((order) => {
              const done = order.status === J.DONE;
              const tag = order.missing ? "Tidak ditemukan" : J.statusLabel(order);
              const tagClass = order.missing || order.status === J.CANCELLED ? "danger" : done ? "" : "pending";
              return `
              <div class="history-item">
                <div class="meta">
                  <strong>#${esc(order.orderNumber)}</strong>
                  <small>${dateTime(order.createdAt)}</small>
                  <small>${order.items.map((i) => `${esc(i.name)} x${i.qty}`).join(", ")}</small>
                  <strong>${formatCurrency(order.total)} <small class="pay-note">· ${esc(J.PAYMENT_LABELS[order.paymentStatus] || "")}</small></strong>
                </div>
                <div class="history-actions">
                  <span class="tag ${tagClass}">${esc(tag)}</span>
                  ${!order.missing ? `<button class="small-btn" data-track="${esc(order.orderNumber)}">Lacak</button>` : ""}
                  <button class="small-btn" data-reorder="${esc(order.orderNumber)}">Pesan Lagi</button>
                </div>
              </div>`;
            }).join("")}
          </div>
        </section>` : renderEmptyState("history")}
      </div>`;
  }

  const findMyOrder = (num) => (state.memberOrders || []).find((o) => o.orderNumber === num) || myOrders().find((o) => o.orderNumber === num);

  function reorder(orderNumber) {
    const order = findMyOrder(orderNumber);
    if (!order) return;
    let added = 0;
    order.items.forEach((i) => { if (addLine(i.id, i.qty, i.extras || [], i.spicy || "Tidak Pedas", i.note || "", true)) added++; });
    if (!added) return showToast("Menu di pesanan ini sedang tidak tersedia.");
    if (added < order.items.length) showToast("Sebagian menu sedang habis dan dilewati.");
    persist();
    navigate("cart");
  }

  function trackOrder(orderNumber) {
    const o = findMyOrder(orderNumber);
    if (!o || !o.accessToken) return;
    state.current = { orderNumber: o.orderNumber, accessToken: o.accessToken };
    state.tracked = null;
    persist();
    navigate("tracking");
  }

  /* ----- keranjang ----- */
  function renderCart() {
    const p = priced();
    if (!p.lines.length) {
      mainView.innerHTML = `
        <div class="page">
          <section class="empty-state">
            <div class="emoji" aria-hidden="true">🛒</div>
            <h3>Keranjang masih kosong</h3>
            <p>Yuk pilih makanan favoritmu.</p>
            <button class="primary-btn" data-view="menu">Lihat Menu</button>
          </section>
        </div>`;
      return;
    }

    mainView.innerHTML = `
      <div class="page">
        <section class="checkout-card">
          <h3>Keranjang</h3>
          <div class="cart-list">
            ${p.lines.map((entry) => `
              <div class="cart-item">
                <img src="${esc(entry.item.image)}" alt="" ${IMG_FALLBACK} />
                <div>
                  <h4>${esc(entry.item.name)}</h4>
                  <div class="cart-item-price">${priceHTML(entry.item, entry.unit)}</div>
                  <div class="badges">
                    ${entry.spicy !== "Tidak Pedas" && J.isSpicyCategory(settings, entry.item.category) ? `<span class="badge">${esc(entry.spicy)}</span>` : ""}
                    ${entry.extras.map((x) => `<span class="badge">${esc(x)}</span>`).join("")}
                  </div>
                  ${entry.note ? `<small class="muted-line">Catatan: ${esc(entry.note)}</small>` : ""}
                </div>
                <div class="cart-item-controls">
                  <div class="qty-controls">
                    <button class="qty-btn" data-qty="decrease" data-key="${esc(entry.key)}" aria-label="Kurangi ${esc(entry.item.name)}">−</button>
                    <span class="qty-value">${entry.quantity}</span>
                    <button class="qty-btn" data-qty="increase" data-key="${esc(entry.key)}" aria-label="Tambah ${esc(entry.item.name)}">+</button>
                  </div>
                </div>
              </div>`).join("")}
          </div>

          <div class="total-box">${totalsHTML("Total")}</div>

          <div class="hero-actions">
            <button class="primary-btn" data-view="checkout">Lanjut ke Checkout</button>
          </div>
        </section>
      </div>`;
  }

  function renderCheckout() {
    const p = priced();
    const voucherApplied = !!p.voucherCode;
    mainView.innerHTML = `
      <div class="page">
        ${closedNotice()}
        <section class="checkout-grid">
          <div class="checkout-card">
            <h3>Checkout</h3>
            <div class="order-mode-box">
              ${orderFieldsHTML()}

              <div class="cart-list">
                ${p.lines.map((entry) => `
                  <div class="cart-item">
                    <img src="${esc(entry.item.image)}" alt="" ${IMG_FALLBACK} />
                    <div>
                      <h4>${esc(entry.item.name)}</h4>
                      <div class="cart-item-price">${entry.quantity}x ${priceHTML(entry.item, entry.unit)}</div>
                    </div>
                    <strong>${formatCurrency((entry.unit - entry.cut) * entry.quantity)}</strong>
                  </div>`).join("")}
              </div>

              <div class="field-group">
                <div>
                  <label for="order-note-input">Catatan Pesanan</label>
                  <textarea id="order-note-input" maxlength="300" placeholder="Tulis catatan untuk restoran...">${esc(state.orderNote)}</textarea>
                </div>
                <div>
                  <label for="voucher-input">Voucher</label>
                  <div class="voucher-row">
                    <input id="voucher-input" type="text" autocapitalize="characters" placeholder="Masukkan kode voucher" value="${esc(voucherApplied ? p.voucherCode : "")}" ${voucherApplied ? "readonly" : ""} />
                    ${voucherApplied ? `<button class="small-btn" data-voucher-remove>Hapus</button>` : `<button class="small-btn" data-voucher-apply>Gunakan</button>`}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <aside class="checkout-card">
            <h3>Pembayaran</h3>
            <div class="payment-options" role="radiogroup" aria-label="Metode pembayaran">
              ${J.PAYMENT_METHODS.map((m) => `
                <label class="radio-option"><input type="radio" name="payment-method" value="${m}" ${state.payment === m ? "checked" : ""} /> <span>${m}</span></label>`).join("")}
            </div>

            <div class="total-box">${totalsHTML("Total Pembayaran")}</div>

            <div class="hero-actions">
              <button class="primary-btn wide" data-payment="start">Pesan Sekarang</button>
            </div>
          </aside>
        </section>
      </div>`;
  }

  function orderInput(paymentClaimed) {
    return {
      mode: state.orderMode, tableNumber: state.tableNumber, customer: state.customerName, whatsapp: state.whatsapp,
      pickupTime: state.pickupTime, payment: state.payment, paymentClaimed, note: state.orderNote, voucher: state.voucher,
      items: state.cart.map((e) => ({ itemId: e.itemId, quantity: e.quantity, extras: e.extras, spicy: e.spicy, note: e.note }))
    };
  }
  function validateOrder() {
    const err = J.validateOrderInput(orderInput(false), settings);
    if (err) showToast(err);
    return !err;
  }

  function renderPayment() {
    const digital = J.isDigital(state.payment);
    const total = formatCurrency(priced().total);
    const busy = state.submitting;
    mainView.innerHTML = `
      <div class="page payment-screen">
        <div class="qr-panel">
          <div class="center">
            <h2 class="panel-title">${digital ? `Bayar dengan ${esc(state.payment)}` : `Bayar di Kasir (${esc(state.payment)})`}</h2>
            <p class="muted-line">Total: <strong>${total}</strong></p>
          </div>
          ${digital ? `
            ${settings.qrisImage ? `<img class="qris-img" src="${esc(settings.qrisImage)}" alt="Kode QRIS Warjo" />
              <ol class="steps">
                <li>Scan QRIS di atas dengan aplikasi bank / e-wallet.</li>
                <li>Bayar tepat <strong>${total}</strong>.</li>
                <li>Tekan <strong>Saya Sudah Bayar</strong>. Kasir akan mencocokkan pembayaranmu.</li>
              </ol>` : `
              <div class="payment-status"><strong>QRIS ada di kasir</strong>Bayar <strong>${total}</strong> dengan scan QRIS di kasir, lalu tekan tombol di bawah.</div>`}
            <button class="primary-btn wide" data-submit="claimed" ${busy ? "disabled" : ""}>${busy ? "Mengirim pesanan..." : "Saya Sudah Bayar"}</button>
          ` : `
            <div class="payment-status"><strong>Info</strong>Pembayaran dilakukan di kasir ${state.orderMode === "dinein" ? "setelah pesanan diantar" : "saat pesanan diambil"}.</div>
            <button class="primary-btn wide" data-submit="unpaid" ${busy ? "disabled" : ""}>${busy ? "Mengirim pesanan..." : "Kirim Pesanan"}</button>
          `}
          <button class="secondary-btn wide" data-view="checkout" ${busy ? "disabled" : ""}>Kembali</button>
        </div>
      </div>`;
  }

  function paymentInfo(order) {
    if (order.paymentStatus === "paid") return "Pembayaran sudah diterima. Terima kasih!";
    if (order.paymentStatus === "claimed") return "Kasir sedang mencocokkan pembayaranmu.";
    return `Bayar ${formatCurrency(order.total)} di kasir ${order.mode === "dinein" ? "setelah pesanan diantar" : "saat mengambil pesanan"}.`;
  }

  function renderSuccess() {
    const order = state.tracked || {};
    mainView.innerHTML = `
      <div class="page order-success">
        <div class="success-card">
          <div class="emoji" aria-hidden="true">🎉</div>
          <h2>Pesanan Berhasil!</h2>
          <div class="order-code">Nomor Pesanan: <strong>#${esc(order.orderNumber)}</strong></div>
          <div class="muted-line">${order.mode === "dinein" ? `Makan di Tempat · Meja ${esc(order.tableNumber)}` : `Bawa Pulang · ambil jam ${esc(order.pickupTime)}`}</div>
          <div class="success-total">Total: ${formatCurrency(order.total || 0)}</div>
          <div class="muted-line">Estimasi: <strong>± ${order.estimateMinutes || settings.estimateBase} menit</strong></div>
          <div class="muted-line">${esc(paymentInfo(order))}</div>
          ${isMember() ? "" : `
          <div class="join-hint">
            Mau pesanan ini tersimpan di riwayat & bisa pesan lagi sekali tekan?
            <button class="link-btn" data-auth-go="daftar">Daftar gratis</button>
          </div>`}
          <div class="success-actions">
            <button class="primary-btn" data-view="tracking">Lihat Status Pesanan</button>
            <button class="secondary-btn" data-view="home">Kembali ke Menu</button>
          </div>
        </div>
      </div>`;
  }

  /* ----- pelacakan ----- */
  async function loadTracked() {
    if (!state.current) { state.tracked = null; state.trackedLoaded = true; return true; }
    try {
      const o = await Store.getOrder(state.current.orderNumber, state.current.accessToken);
      const before = state.tracked;
      state.tracked = o;
      state.trackError = "";
      const wasLoaded = state.trackedLoaded;
      state.trackedLoaded = true;
      if (o) rememberOrder(o);
      return !wasLoaded || !before || !o || before.status !== o.status || before.paymentStatus !== o.paymentStatus;
    } catch (e) {
      if (!state.trackedLoaded) { state.trackedLoaded = true; state.trackError = e.message; return true; }
      return false;
    }
  }

  function renderTracking() {
    if (!state.trackedLoaded) {
      mainView.innerHTML = `<div class="page"><div class="empty-state"><p>Memuat status pesanan...</p></div></div>`;
      return;
    }
    const order = state.tracked;
    if (!order) {
      mainView.innerHTML = `<div class="page">${state.current ? `
        <div class="empty-state">
          <div class="emoji" aria-hidden="true">❓</div>
          <h3>Pesanan #${esc(state.current.orderNumber)} tidak ditemukan</h3>
          <p>${state.trackError ? esc(state.trackError) : "Mungkin sudah dihapus oleh kasir. Silakan tanya langsung ke kasir."}</p>
          <button class="primary-btn" data-view="menu">Lihat Menu</button>
        </div>` : renderEmptyState("tracking")}<p class="center-note"><button class="link-btn" data-view="lacak">Pesan dari HP lain? Lacak dengan nomor pesanan</button></p></div>`;
      return;
    }
    mainView.innerHTML = `<div class="page">${trackingCardHTML(order)}<p class="center-note"><button class="link-btn" data-view="lacak">Lacak pesanan lain dengan nomor pesanan</button></p></div>`;
  }

  function trackingCardHTML(order) {
    const cancelled = order.status === J.CANCELLED;
    const step = Math.max(0, Math.min(J.DONE, order.status || 0));
    const done = step === J.DONE;
    return `
        <section class="order-tracking-card">
          <div class="tracking-head">
            <h3>Pesanan #${esc(order.orderNumber)}</h3>
            <span class="tag ${order.paymentStatus === "paid" ? "" : "pending"}">${esc(J.PAYMENT_LABELS[order.paymentStatus] || "")}</span>
          </div>
          ${cancelled ? `
          <div class="notice danger" role="status"><strong>Pesanan ini dibatalkan.</strong> Kalau sudah membayar, silakan hubungi kasir untuk pengembalian dana.</div>` : `
          <ol class="order-tracker" aria-label="Status pesanan">
            ${J.STATUS_LABELS.map((_, index) => {
              const cls = index < step || done ? "completed" : index === step ? "active" : "";
              return `<li class="status-step ${cls}" ${index === step && !done ? 'aria-current="step"' : ""}>
                <span class="dot" aria-hidden="true"></span><span>${esc(J.statusLabel(order, index))}</span></li>`;
            }).join("")}
          </ol>
          <div class="tracking-info">
            ${done ? "<strong>Pesanan selesai. Terima kasih!</strong>" : `<strong>Estimasi ± ${order.estimateMinutes} menit sejak dipesan</strong>`}
            <p>${order.mode === "dinein" ? `Pesanan akan diantar ke Meja ${esc(order.tableNumber)}.` : `Ambil di kasir jam ${esc(order.pickupTime)}.`}</p>
            <p>${esc(paymentInfo(order))}</p>
          </div>`}
          <ul class="tracking-items">
            ${order.items.map((i) => `<li>${i.qty}× ${esc(i.name)}</li>`).join("")}
          </ul>
          <div class="summary-total"><span>Total</span><span>${formatCurrency(order.total)}</span></div>
        </section>`;
  }

  function startTrackingPoll() {
    stopTrackingPoll();
    const tick = () => loadTracked().then((changed) => { if (changed && state.currentView === "tracking") renderTracking(); });
    tick();
    state.trackTimer = setInterval(() => {
      if (state.currentView !== "tracking") return stopTrackingPoll();
      if (!document.hidden) tick();
    }, TRACK_POLL_MS);
  }
  function stopTrackingPoll() {
    clearInterval(state.trackTimer);
    state.trackTimer = null;
  }

  /* =====================================================================
     Kirim pesanan
     ===================================================================== */
  async function submitOrder(paymentClaimed) {
    if (state.submitting) return;
    syncData();
    if (pruneCart()) {
      persist();
      showToast("Stok atau menu berubah, keranjang sudah disesuaikan. Cek lagi sebelum memesan.");
      return navigate("cart");
    }
    const input = orderInput(paymentClaimed);
    const err = J.validateOrderInput(input, settings);
    if (err) return showToast(err);

    state.submitting = true;
    render();
    try {
      const order = await Store.placeOrder(input);
      rememberOrder(order);
      state.current = { orderNumber: order.orderNumber, accessToken: order.accessToken };
      state.tracked = order;
      state.trackedLoaded = true;
      state.justOrdered = true;
      state.cart = [];
      state.voucher = "";
      state.orderNote = "";
      state.submitting = false;
      persist();
      navigate("success");
    } catch (e) {
      state.submitting = false;
      syncData();
      pruneCart();
      showToast(e.message || "Gagal mengirim pesanan. Coba lagi.");
      render();
    }
  }

  /* =====================================================================
     Modal (detail menu & mode pemesanan)
     ===================================================================== */
  function openModal(html, focusSelector) {
    if (!modalRoot.innerHTML) state.lastFocus = document.activeElement;
    modalRoot.innerHTML = html;
    const target = modalRoot.querySelector(focusSelector) || modalRoot.querySelector("button, input");
    if (target) target.focus();
  }
  function closeModal(restoreFocus = true) {
    const had = !!modalRoot.innerHTML;
    state.modal = null;
    modalRoot.innerHTML = "";
    if (had && restoreFocus && state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus();
    if (had) state.lastFocus = null;
  }

  function openItemModal(itemId) {
    const item = getItemById(itemId);
    if (!item) return;
    if (item.stock <= 0) return showToast(`${item.name} sedang habis`);
    state.modal = { id: itemId, qty: 1 };
    const showSpicy = J.isSpicyCategory(settings, item.category);
    const extras = J.extrasOf(item);

    openModal(`
      <div class="modal-backdrop" data-dismiss="true">
        <div class="detail-modal-content" role="dialog" aria-modal="true" aria-labelledby="item-modal-title">
          <div class="modal-header">
            <span></span>
            <button class="close-btn" data-close-modal="true" aria-label="Tutup">✕</button>
          </div>
          <div class="modal-content">
            <div class="modal-media"><img src="${esc(item.image)}" alt="${esc(item.name)}" ${IMG_FALLBACK} /></div>

            <div class="modal-title-row">
              <h3 id="item-modal-title">${esc(item.name)}</h3>
              <span class="meta-badge">${esc(item.badge || item.category)}</span>
            </div>

            <div class="detail-copy">${esc(item.description)}</div>
            <div class="meta-row"><span>Harga</span><strong>${priceHTML(item)}</strong></div>

            ${showSpicy ? `
            <fieldset class="option-group">
              <legend>Level Pedas</legend>
              <div class="option-list">
                ${J.SPICY_LEVELS.map((level, i) => `
                  <label class="option-item">
                    <span>${level}</span>
                    <input type="radio" name="spicy-level" value="${level}" ${i === 0 ? "checked" : ""} />
                  </label>`).join("")}
              </div>
            </fieldset>` : ""}

            ${extras.length ? `
            <fieldset class="option-group">
              <legend>Extra</legend>
              <div class="option-list">
                ${extras.map((extra) => `
                  <label class="option-item">
                    <span>${esc(extra.label)} +${formatCurrency(extra.price)}</span>
                    <input type="checkbox" data-extra="${esc(extra.label)}" />
                  </label>`).join("")}
              </div>
            </fieldset>` : ""}

            <div class="option-group">
              <label for="modal-note" class="legend">Catatan</label>
              <textarea id="modal-note" maxlength="200" placeholder="Contoh: jangan pakai bawang"></textarea>
            </div>
          </div>

          <div class="modal-footer">
            <div class="qty-controls">
              <button class="qty-btn" data-modal-qty="decrease" aria-label="Kurangi jumlah">−</button>
              <span class="qty-value" id="modal-qty-value" aria-live="polite">1</span>
              <button class="qty-btn" data-modal-qty="increase" aria-label="Tambah jumlah">+</button>
            </div>
            <div class="modal-total"><strong id="modal-total">${formatCurrency(item.price - J.discountCut(item))}</strong></div>
            <button class="primary-btn" data-add-modal="true">Tambah ke Keranjang</button>
          </div>
        </div>
      </div>`, ".close-btn");
  }

  const selectedModalExtras = () => Array.from(document.querySelectorAll("#modal-root [data-extra]:checked")).map((i) => i.dataset.extra);
  function updateModalTotal() {
    if (!state.modal) return;
    const item = getItemById(state.modal.id);
    if (!item) return closeModal();
    const [line] = J.priceLines([{ itemId: item.id, quantity: state.modal.qty, extras: selectedModalExtras() }], getItemById, settings, "").lines;
    document.getElementById("modal-qty-value").textContent = state.modal.qty;
    document.getElementById("modal-total").textContent = formatCurrency((line.unit - line.cut) * state.modal.qty);
  }

  function openOrderModeModal(selectedMode = "") { renderOrderModeModal(selectedMode); }

  function renderOrderModeModal(selectedMode = "") {
    const isDineIn = selectedMode === "dinein";
    openModal(`
      <div class="modal-backdrop" data-mode-modal="true">
        <div class="detail-modal-content order-mode-modal" role="dialog" aria-modal="true" aria-labelledby="mode-modal-title">
          <div class="modal-header">
            <h3 id="mode-modal-title">Pilih Mode Pemesanan</h3>
            <button class="close-btn" data-close-mode="true" aria-label="Tutup">✕</button>
          </div>
          <div class="modal-content">
            <p class="muted-line">Bagaimana Anda ingin memesan hari ini?</p>
            <div class="mode-grid">
              <button class="mode-btn ${isDineIn ? "active" : ""}" data-mode-choice="dinein" aria-pressed="${isDineIn}">
                <span aria-hidden="true">🍽️</span><strong>Makan di Tempat</strong><small>Diantar ke meja</small>
              </button>
              <button class="mode-btn ${selectedMode === "takeaway" ? "active" : ""}" data-mode-choice="takeaway" aria-pressed="${selectedMode === "takeaway"}">
                <span aria-hidden="true">🥡</span><strong>Bawa Pulang</strong><small>Ambil sendiri</small>
              </button>
            </div>
            ${isDineIn ? `
              <div class="field-group mode-details">
                <img class="modal-brand-logo" src="${esc(settings.logo || "img/logo-warjo.png")}" alt="" />
                <label for="modal-table-number">Nomor Meja</label>
                <input id="modal-table-number" type="number" min="1" max="${settings.tableCount}" inputmode="numeric" value="${esc(state.tableNumber)}" placeholder="Masukkan nomor meja (1-${settings.tableCount})" />
                <small class="field-help">Nomor meja ada di stiker QR di meja kamu.</small>
                <button class="primary-btn" data-confirm-dinein>Mulai Memesan</button>
              </div>
            ` : selectedMode === "takeaway" ? `
              <div class="field-group mode-details">
                <p class="field-help">Pesanan akan disiapkan untuk diambil di kasir. Nama, WhatsApp, dan jam ambil diisi saat checkout.</p>
                <button class="primary-btn" data-confirm-takeaway>Mulai Memesan</button>
              </div>
            ` : ""}
          </div>
        </div>
      </div>`, isDineIn ? "#modal-table-number" : selectedMode ? "[data-confirm-takeaway]" : ".mode-btn");
  }

  function dismissModeModal() {
    state.modeChosen = true;
    persist();
    closeModal();
    render();
  }

  /* =====================================================================
     Halaman informasi: Tentang, Kontak, FAQ, S&K, Privasi, Testimoni, Lacak
     Isi teks di js/content.js; info usaha dari admin → Pengaturan.
     ===================================================================== */
  const C = window.WarjoContent || { about: { story: [], visi: "", misi: [], nilai: [] }, faq: [], terms: [], privacy: [], updated: "" };
  const biz = () => settings.business || {};
  const bizName = () => biz().name || "Warjo";
  const igHandle = () => String(biz().instagram || "").trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/\/.*$/, "");
  const backLink = (to = "account", label = "Kembali") => `<button class="link-btn back-link" data-view="${to}">← ${label}</button>`;
  const mapsQuery = () => String(biz().mapsQuery || biz().address || "").trim();

  /** Baris kontak usaha (alamat, telepon/WA, email, Instagram, jam buka). Hanya yang diisi admin. */
  function bizContactHTML() {
    const b = biz();
    const rows = [];
    rows.push(`<li><span aria-hidden="true">🕒</span><span>${esc(J.hoursLabel(settings))}</span></li>`);
    if (b.address) rows.push(`<li><span aria-hidden="true">📍</span><span>${esc(b.address)}</span></li>`);
    if (b.phone) {
      const wa = J.validWhatsapp(b.phone) ? ` · <a href="https://wa.me/${J.waNumber(b.phone)}" target="_blank" rel="noopener">Chat WhatsApp</a>` : "";
      rows.push(`<li><span aria-hidden="true">📞</span><span><a href="tel:${esc(String(b.phone).replace(/[^\d+]/g, ""))}">${esc(b.phone)}</a>${wa}</span></li>`);
    }
    if (b.email) rows.push(`<li><span aria-hidden="true">✉️</span><span><a href="mailto:${esc(b.email)}">${esc(b.email)}</a></span></li>`);
    if (igHandle()) rows.push(`<li><span aria-hidden="true">📷</span><span><a href="https://instagram.com/${encodeURIComponent(igHandle())}" target="_blank" rel="noopener">@${esc(igHandle())}</a></span></li>`);
    return `<ul class="biz-list">${rows.join("")}</ul>`;
  }

  function renderAbout() {
    const a = C.about;
    mainView.innerHTML = `
      <div class="page info-page">
        ${backLink()}
        <section class="info-hero">
          <img src="${esc(settings.logo || "img/logo-warjo.png")}" alt="" class="info-logo" ${IMG_FALLBACK} />
          <div><h2>Tentang ${esc(bizName())}</h2>${biz().tagline ? `<p>${esc(biz().tagline)}</p>` : ""}</div>
        </section>
        <section class="info-card">
          <h3>Cerita kami</h3>
          ${a.story.map((p) => `<p>${esc(p)}</p>`).join("")}
        </section>
        <div class="info-two">
          <section class="info-card"><h3>Visi</h3><p>${esc(a.visi)}</p></section>
          <section class="info-card"><h3>Misi</h3><ol class="info-list">${a.misi.map((m) => `<li>${esc(m)}</li>`).join("")}</ol></section>
        </div>
        <section class="info-card">
          <h3>Yang kami jaga</h3>
          <div class="value-grid">${a.nilai.map((n) => `<div class="value"><span aria-hidden="true">${esc(n.icon)}</span><strong>${esc(n.title)}</strong><small>${esc(n.text)}</small></div>`).join("")}</div>
        </section>
        <section class="info-card">
          <h3>Kunjungi kami</h3>
          ${bizContactHTML()}
          <div class="hero-actions">
            <button class="primary-btn" data-view="menu">Lihat Menu</button>
            <button class="secondary-btn" data-view="kontak">Hubungi Kami</button>
          </div>
        </section>
      </div>`;
  }

  /* ----- Kontak ----- */
  let contactSent = "";
  function renderContact() {
    const q = mapsQuery();
    const c = state.customer;
    const defContact = (c && (c.whatsapp || c.email)) || state.whatsapp || "";
    const defName = (c && c.name) || state.customerName || "";
    mainView.innerHTML = `
      <div class="page info-page">
        ${backLink()}
        <h2 class="page-title">Kontak Kami</h2>
        <p class="field-help">Ada pertanyaan, kritik, saran, atau mau pesan untuk acara? Kirim pesan di bawah, kami balas lewat WhatsApp atau email.</p>
        <div class="info-two">
          <section class="info-card">
            ${contactSent ? `
              <div class="sent-box" role="status">
                <div class="emoji" aria-hidden="true">✅</div>
                <h3>Pesan terkirim</h3>
                <p>Terima kasih, ${esc(contactSent)}. Kami akan membalas secepatnya.</p>
                <button class="secondary-btn" data-contact-again>Kirim pesan lain</button>
              </div>` : `
            <h3>Kirim pesan</h3>
            <form id="contact-form" class="field-group" novalidate>
              <label><span>Nama</span><input name="name" type="text" autocomplete="name" maxlength="60" value="${esc(defName)}" required /></label>
              <label><span>WhatsApp atau email</span><input name="contact" type="text" autocomplete="email" maxlength="120" value="${esc(defContact)}" placeholder="08123456789 atau nama@email.com" required /></label>
              <label><span>Pesan</span><textarea name="message" rows="5" maxlength="1000" placeholder="Tulis pesanmu di sini" required></textarea></label>
              <button class="primary-btn" type="submit">Kirim Pesan</button>
            </form>`}
          </section>
          <section class="info-card">
            <h3>${esc(bizName())}</h3>
            ${bizContactHTML()}
            ${q ? `<div class="map-wrap"><iframe title="Peta lokasi ${esc(bizName())}" src="https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=16&output=embed" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe></div>
              <a class="link-btn" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}" target="_blank" rel="noopener">Buka di Google Maps ↗</a>` : `<p class="field-help">Lokasi belum diatur oleh pengelola.</p>`}
          </section>
        </div>
      </div>`;
  }
  async function submitContact(form) {
    const data = Object.fromEntries(new FormData(form));
    const err = J.validateMessage(data);
    if (err) return showToast(err);
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    btn.textContent = "Mengirim...";
    try {
      await Store.sendMessage(data);
      contactSent = String(data.name).trim().split(/\s+/)[0];
      renderContact();
    } catch (e) {
      showToast(e.message || "Pesan gagal dikirim. Coba lagi.");
      if (document.contains(btn)) { btn.disabled = false; btn.textContent = "Kirim Pesan"; }
    }
  }

  /* ----- FAQ ----- */
  let faqQ = "";
  function renderFaq() {
    const cats = [...new Set(C.faq.map((f) => f.cat))];
    mainView.innerHTML = `
      <div class="page info-page">
        ${backLink()}
        <h2 class="page-title">Pertanyaan Umum (FAQ)</h2>
        <label class="faq-search"><span class="sr-only">Cari pertanyaan</span>
          <input id="faq-search" type="search" placeholder="Cari: bayar, pedas, lacak, password..." value="${esc(faqQ)}" autocomplete="off" /></label>
        <p id="faq-count" class="field-help" aria-live="polite"></p>
        ${cats.map((cat) => `<section class="faq-group" data-faq-group>
          <h3>${esc(cat)}</h3>
          ${C.faq.filter((f) => f.cat === cat).map((f) => `<details class="faq" data-faq="${esc(`${f.q} ${f.a}`.toLowerCase())}"><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("")}
        </section>`).join("")}
        <div id="faq-empty" class="empty-state hidden"><div class="emoji" aria-hidden="true">🤔</div><h3>Belum ada jawabannya</h3><p>Tanyakan langsung ke kami.</p></div>
        <section class="info-card center">
          <p>Pertanyaanmu belum terjawab?</p>
          <button class="primary-btn" data-view="kontak">Hubungi Kami</button>
        </section>
      </div>`;
    filterFaq(faqQ);
  }
  function filterFaq(q) {
    faqQ = q;
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    document.querySelectorAll("[data-faq]").forEach((d) => {
      const ok = words.every((w) => d.dataset.faq.includes(w));
      d.classList.toggle("hidden", !ok);
      if (ok) shown += 1;
      d.open = !!words.length && ok && shown <= 3; // buka otomatis hasil teratas
    });
    document.querySelectorAll("[data-faq-group]").forEach((g) => g.classList.toggle("hidden", !g.querySelector("[data-faq]:not(.hidden)")));
    const count = document.getElementById("faq-count");
    if (count) count.textContent = words.length ? `${shown} pertanyaan cocok` : "";
    const empty = document.getElementById("faq-empty");
    if (empty) empty.classList.toggle("hidden", shown > 0);
  }

  /* ----- S&K & Privasi ----- */
  function renderLegal(kind) {
    const terms = kind === "syarat";
    const list = terms ? C.terms : C.privacy;
    mainView.innerHTML = `
      <div class="page info-page">
        ${backLink()}
        <article class="info-card legal">
          <h2 class="page-title">${terms ? "Syarat & Ketentuan" : "Kebijakan Privasi"}</h2>
          ${C.updated ? `<p class="field-help">Terakhir diperbarui ${esc(C.updated)}</p>` : ""}
          ${list.map((s) => `<h3>${esc(s.h)}</h3>${s.p.map((p) => `<p>${esc(p)}</p>`).join("")}`).join("")}
          <p class="field-help">Pertanyaan tentang ${terms ? "ketentuan ini" : "data pribadimu"}? <button class="link-btn" data-view="kontak">Hubungi kami</button>.</p>
        </article>
      </div>`;
  }

  /* ----- Testimoni ----- */
  let reviews = null;
  let reviewsError = "";
  let reviewDone = false;
  function loadReviews() {
    Store.listReviews()
      .then((list) => { reviews = list; reviewsError = ""; })
      .catch((e) => { reviews = []; reviewsError = e.message || "Ulasan belum bisa dimuat."; })
      .then(() => { if (state.currentView === "testimoni") renderTestimoni(); });
  }
  const starsHTML = (n) => `<span class="stars" aria-label="${n} dari 5 bintang">${"★".repeat(n)}<span class="off" aria-hidden="true">${"★".repeat(5 - n)}</span></span>`;
  function renderTestimoni() {
    if (reviews === null) {
      mainView.innerHTML = `<div class="page info-page">${backLink()}<div class="empty-state"><p>Memuat testimoni...</p></div></div>`;
      loadReviews();
      return;
    }
    const n = reviews.length;
    const avg = n ? reviews.reduce((s, r) => s + r.rating, 0) / n : 0;
    const dist = [5, 4, 3, 2, 1].map((k) => [k, reviews.filter((r) => r.rating === k).length]);
    const mine = isMember() ? reviews.filter((r) => r.customerId === state.customer.id).length : 0;
    const form = !isMember() ? `
        <section class="info-card center">
          <h3>Mau berbagi pengalaman?</h3>
          <p class="field-help">Menulis testimoni khusus member, supaya ulasan berasal dari pelanggan sungguhan.</p>
          <div class="join-actions"><button class="primary-btn" data-auth-go="daftar">Daftar Gratis</button><button class="secondary-btn" data-auth-go="masuk">Masuk</button></div>
        </section>` : reviewDone ? `
        <section class="info-card center" role="status"><h3>Terima kasih, ${esc(firstName() || "Kak")}!</h3><p class="field-help">Ulasanmu sudah tampil. Pengelola dapat menyembunyikan ulasan yang melanggar <button class="link-btn" data-view="syarat">ketentuan</button>.</p>
          <button class="secondary-btn" data-review-again>Tulis ulasan lain</button></section>` : `
        <section class="info-card">
          <h3>Tulis testimoni</h3>
          <form id="review-form" class="field-group" novalidate>
            <fieldset class="star-input"><legend>Rating</legend>
              ${[1, 2, 3, 4, 5].map((k) => `<input type="radio" id="rate-${k}" name="rating" value="${k}" ${k === 5 ? "checked" : ""} /><label for="rate-${k}" title="${k} bintang"><span class="sr-only">${k} bintang</span>★</label>`).join("")}
            </fieldset>
            <label><span>Menu yang diulas (opsional)</span><select name="itemId"><option value="">Pengalaman secara umum</option>${menuData.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("")}</select></label>
            <label><span>Ulasan</span><textarea name="text" rows="4" maxlength="500" placeholder="Ceritakan rasa, pelayanan, atau suasananya" required></textarea></label>
            <small class="field-help">Tampil dengan nama ${esc(state.customer.name || "kamu")}.${mine ? ` Kamu sudah menulis ${mine} ulasan.` : ""}</small>
            <button class="primary-btn" type="submit">Kirim Testimoni</button>
          </form>
        </section>`;
    mainView.innerHTML = `
      <div class="page info-page">
        ${backLink()}
        <h2 class="page-title">Testimoni Pelanggan</h2>
        ${reviewsError ? `<div class="notice danger" role="status">${esc(reviewsError)}</div>` : ""}
        <section class="info-card rating-summary">
          <div class="rating-big"><b>${n ? avg.toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "–"}</b>${n ? starsHTML(Math.round(avg)) : ""}<small>${n} ulasan</small></div>
          <ul class="rating-dist" aria-label="Sebaran rating">
            ${dist.map(([k, c]) => `<li><span>${k} ★</span><span class="track"><span class="fill" style="width:${n ? (c / n) * 100 : 0}%"></span></span><span class="cnt">${c}</span></li>`).join("")}
          </ul>
        </section>
        ${form}
        ${n ? `<div class="review-list">${reviews.map((r) => `
          <article class="review">
            <header><span class="avatar sm" aria-hidden="true">${esc(String(r.name || "?").trim().charAt(0).toUpperCase())}</span>
              <div><strong>${esc(r.name || "Pelanggan")}</strong><small>${starsHTML(r.rating)} · ${esc(new Date(r.createdAt).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }))}</small></div></header>
            ${r.itemName ? `<p class="review-item">Tentang: ${esc(r.itemName)}</p>` : ""}
            <p>${esc(r.text)}</p>
          </article>`).join("")}</div>` : `<div class="empty-state"><div class="emoji" aria-hidden="true">⭐</div><h3>Belum ada testimoni</h3><p>Jadilah yang pertama menulis ulasan.</p></div>`}
      </div>`;
  }
  async function submitReview(form) {
    const data = Object.fromEntries(new FormData(form));
    const err = J.validateReview(data);
    if (err) return showToast(err);
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    btn.textContent = "Mengirim...";
    try {
      await Store.addReview({ itemId: data.itemId, rating: Number(data.rating), text: data.text });
      reviewDone = true;
      reviews = null;
      renderTestimoni();
    } catch (e) {
      showToast(e.message || "Ulasan gagal dikirim.");
      if (document.contains(btn)) { btn.disabled = false; btn.textContent = "Kirim Testimoni"; }
    }
  }

  /* ----- Lacak pesanan (nomor pesanan + WA / nomor meja) ----- */
  const lookup = { num: "", verify: "", order: null, error: "", busy: false };
  function renderLookup() {
    const recent = myOrders().slice(0, 3);
    mainView.innerHTML = `
      <div class="page info-page">
        ${backLink("orders", "Pesanan")}
        <h2 class="page-title">Lacak Pesanan</h2>
        <p class="field-help">Pesan dari HP lain atau riwayat di HP ini terhapus? Masukkan nomor pesanan (ada di struk / layar setelah memesan) dan nomor WhatsApp yang dipakai. Untuk makan di tempat, boleh pakai nomor meja.</p>
        <section class="info-card">
          <form id="lookup-form" class="field-group lookup-form" novalidate>
            <label><span>Nomor pesanan</span><input name="num" type="text" maxlength="20" autocomplete="off" autocapitalize="characters" value="${esc(lookup.num)}" placeholder="mis. WJ-1206-001" required /></label>
            <label><span>Nomor WhatsApp atau nomor meja</span><input name="verify" type="text" inputmode="tel" maxlength="20" autocomplete="off" value="${esc(lookup.verify)}" placeholder="08123456789 atau 5" required /></label>
            <button class="primary-btn" type="submit" ${lookup.busy ? "disabled" : ""}>${lookup.busy ? "Mencari..." : "Lacak"}</button>
          </form>
          ${recent.length ? `<p class="field-help">Pesanan di perangkat ini: ${recent.map((o) => `<button class="link-btn" data-track="${esc(o.orderNumber)}">#${esc(o.orderNumber)}</button>`).join(" ")}</p>` : ""}
        </section>
        ${lookup.error ? `<div class="notice danger" role="alert">${esc(lookup.error)}</div>` : ""}
        ${lookup.order ? `${trackingCardHTML(lookup.order)}
          <div class="hero-actions center"><button class="secondary-btn" data-lookup-refresh ${lookup.busy ? "disabled" : ""}>↻ Perbarui status</button></div>` : ""}
      </div>`;
  }
  async function runLookup() {
    if (lookup.busy) return;
    lookup.busy = true;
    lookup.error = "";
    renderLookup();
    try {
      const o = await Store.trackOrder(lookup.num, lookup.verify);
      lookup.order = o;
      if (!o) lookup.error = "Pesanan tidak ditemukan. Cek lagi nomor pesanan dan nomor WhatsApp / meja yang dipakai saat memesan.";
    } catch (e) {
      lookup.order = null;
      lookup.error = e.message || "Gagal memeriksa pesanan. Coba lagi.";
    }
    lookup.busy = false;
    if (state.currentView === "lacak") renderLookup();
  }
  function submitLookup(form) {
    const data = Object.fromEntries(new FormData(form));
    lookup.num = String(data.num || "").trim().toUpperCase();
    lookup.verify = String(data.verify || "").trim();
    if (!lookup.num) return showToast("Isi nomor pesanan.");
    if (!J.validWhatsapp(lookup.verify) && !/^\d{1,3}$/.test(lookup.verify)) return showToast("Isi nomor WhatsApp (mis. 08123456789) atau nomor meja.");
    runLookup();
  }

  /* ----- Footer ----- */
  const siteFooter = document.getElementById("site-footer");
  function renderFooter() {
    if (!siteFooter) return;
    const b = biz();
    siteFooter.innerHTML = `
      <div class="footer-inner">
        <div class="footer-brand">
          <img src="${esc(settings.logo || "img/logo-warjo.png")}" alt="${esc(bizName())}" ${IMG_FALLBACK} />
          ${b.tagline ? `<p>${esc(b.tagline)}</p>` : ""}
          ${bizContactHTML()}
        </div>
        <nav class="footer-col" aria-label="Pesan">
          <h4>Pesan</h4>
          <button class="link-btn" data-view="menu">Menu</button>
          <button class="link-btn" data-view="promo">Promo</button>
          <button class="link-btn" data-view="lacak">Lacak Pesanan</button>
          <button class="link-btn" data-view="testimoni">Testimoni</button>
        </nav>
        <nav class="footer-col" aria-label="Informasi">
          <h4>Informasi</h4>
          <button class="link-btn" data-view="tentang">Tentang Kami</button>
          <button class="link-btn" data-view="kontak">Kontak</button>
          <button class="link-btn" data-view="faq">FAQ</button>
          <button class="link-btn" data-view="syarat">Syarat & Ketentuan</button>
          <button class="link-btn" data-view="privasi">Kebijakan Privasi</button>
        </nav>
      </div>
      <p class="footer-copy">© ${new Date().getFullYear()} ${esc(bizName())}. Semua hak dilindungi.</p>`;
  }

  /* =====================================================================
     Render utama
     ===================================================================== */
  function render() {
    if (!state.ready) return;
    renderHeader();
    switch (state.currentView) {
      case "menu": renderMenu(); break;
      case "promo": renderPromo(); break;
      case "orders": renderOrders(); break;
      case "account": renderAccount(); break;
      case "favorite": renderFavorite(); break;
      case "history": renderHistory(); break;
      case "cart": renderCart(); break;
      case "checkout": renderCheckout(); break;
      case "payment": renderPayment(); break;
      case "success": renderSuccess(); break;
      case "tracking": renderTracking(); break;
      case "daftar":
      case "masuk": renderAuth(state.currentView); break;
      case "lupa": renderForgot(); break;
      case "sandi": renderPassword(); break;
      case "tentang": renderAbout(); break;
      case "kontak": renderContact(); break;
      case "faq": renderFaq(); break;
      case "syarat":
      case "privasi": renderLegal(state.currentView); break;
      case "testimoni": renderTestimoni(); break;
      case "lacak": renderLookup(); break;
      default: renderHome();
    }
    renderFooter();
    updateCartBadges();
    persist();
  }

  const floatingCart = document.createElement("div");
  floatingCart.className = "floating-cart hidden";
  document.body.appendChild(floatingCart);

  function updateCartBadges() {
    const count = getCartCount();
    document.querySelectorAll(".cart-count-badge").forEach((badge) => {
      badge.textContent = count;
      badge.classList.toggle("hidden", !count);
    });
    const active = activeMyOrders().length;
    document.querySelectorAll(".orders-badge").forEach((b) => { b.textContent = active; b.classList.toggle("hidden", !active); });
    const show = count > 0 && !HIDE_FLOATING_CART_ON.includes(state.currentView);
    floatingCart.classList.toggle("hidden", !show);
    document.body.classList.toggle("has-floating-cart", show);
    if (show) {
      floatingCart.innerHTML = `
        <div class="floating-cart-info">
          <span aria-hidden="true">🛒</span>
          <div><strong>${count} item</strong><small>${formatCurrency(priced().total)}</small></div>
        </div>
        <button class="primary-btn" data-view="cart">Lihat Keranjang →</button>`;
    }
  }

  /** Render ulang tanpa mengganggu pelanggan yang sedang mengetik / membuka modal. */
  function softRender() {
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    if (!modalRoot.innerHTML && !typing && !FORM_VIEWS.includes(state.currentView)) return render();
    const grid = mainView.querySelector(".grid-menu");
    if (grid) grid.innerHTML = gridHTML(getFilteredMenu());
    renderHeader();
    updateCartBadges();
    if (state.modal) updateModalTotal();
  }

  /* =====================================================================
     Event (delegasi: satu listener untuk semua elemen)
     ===================================================================== */
  function onSearch(value) {
    state.searchTerm = value;
    if (state.currentView !== "menu") { navigate("menu"); return; }
    const menuInput = document.getElementById("search-input-menu");
    if (menuInput && document.activeElement !== menuInput) menuInput.value = value;
    if (document.activeElement !== headerSearch) headerSearch.value = value;
    const grid = mainView.querySelector(".grid-menu");
    if (grid) grid.innerHTML = gridHTML(getFilteredMenu());
  }

  document.addEventListener("click", (e) => {
    const t = e.target;
    const hit = (sel) => t.closest(sel);
    let el;

    if (hit("[data-retry]")) return void boot();
    if (!state.ready) return;
    if ((el = hit("[data-favorite]"))) return void toggleFavorite(el.dataset.favorite);
    if ((el = hit("[data-auth-go]"))) return goAuth(el.dataset.authGo);
    if ((el = hit("[data-auth-tab]"))) { state.authNotice = ""; return navigate(el.dataset.authTab); }
    if (hit("[data-signout]")) return void signOut();
    if (hit("[data-forgot]")) {
      const em = document.querySelector("#auth-form [name=email]");
      if (em) state.authEmail = em.value.trim();
      return navigate("lupa");
    }
    if (hit("[data-forgot-again]")) { state.resetSent = ""; return render(); }
    if (hit("[data-contact-again]")) { contactSent = ""; return renderContact(); }
    if (hit("[data-review-again]")) { reviewDone = false; return renderTestimoni(); }
    if (hit("[data-lookup-refresh]")) return void runLookup();

    // modal detail
    if (hit("[data-close-modal]")) return closeModal();
    if (t.classList && t.classList.contains("modal-backdrop") && t.dataset.dismiss) return closeModal();
    if ((el = hit("[data-modal-qty]")) && state.modal) {
      const item = getItemById(state.modal.id);
      if (!item) return closeModal();
      const room = item.stock - itemQtyInCart(item.id);
      if (el.dataset.modalQty === "increase") {
        if (state.modal.qty >= room) return showToast(`Stok ${item.name} tinggal ${item.stock}`);
        state.modal.qty += 1;
      } else state.modal.qty = Math.max(1, state.modal.qty - 1);
      return updateModalTotal();
    }
    if (hit("[data-add-modal]") && state.modal) {
      const spicy = document.querySelector('#modal-root input[name="spicy-level"]:checked')?.value || "Tidak Pedas";
      const note = (document.getElementById("modal-note")?.value || "").trim();
      if (addToCart(state.modal.id, state.modal.qty, selectedModalExtras(), spicy, note)) closeModal();
      return;
    }

    // modal mode pemesanan
    if ((el = hit("[data-mode-choice]"))) return renderOrderModeModal(el.dataset.modeChoice);
    if (hit("[data-confirm-dinein]")) {
      const n = document.getElementById("modal-table-number").value;
      if (!n || !Number.isInteger(Number(n)) || Number(n) < 1 || Number(n) > settings.tableCount) return showToast(`Masukkan nomor meja 1-${settings.tableCount}.`);
      state.orderMode = "dinein";
      state.tableNumber = String(Number(n));
      return dismissModeModal();
    }
    if (hit("[data-confirm-takeaway]")) { state.orderMode = "takeaway"; return dismissModeModal(); }
    if (hit("[data-close-mode]")) return dismissModeModal();
    if (hit("[data-open-mode]") || hit("#table-indicator")) return openOrderModeModal(state.orderMode);

    // navigasi & filter
    if ((el = hit("[data-view]"))) return navigate(el.dataset.view);
    if ((el = hit("[data-category]"))) { state.activeCategory = el.dataset.category; return render(); }
    if ((el = hit("[data-soon]"))) return showToast(`${el.dataset.soon} segera hadir`);

    // tambah / kurang
    if ((el = hit("[data-open-item]"))) return openItemModal(el.dataset.openItem);
    if ((el = hit("[data-qty]"))) {
      const delta = el.dataset.qty === "increase" ? 1 : -1;
      return el.dataset.key ? changeEntryQty(el.dataset.key, delta) : changeItemQty(el.dataset.itemId, delta);
    }

    // checkout
    if ((el = hit("[data-order-mode]"))) { state.orderMode = el.dataset.orderMode; state.modeChosen = true; return render(); }
    if (hit("[data-voucher-apply]")) {
      const v = J.findVoucher(settings, document.getElementById("voucher-input").value);
      if (!v) return showToast("Kode voucher tidak valid.");
      state.voucher = v.code;
      showToast(`Voucher ${v.code} dipakai`);
      return render();
    }
    if (hit("[data-voucher-remove]")) { state.voucher = ""; return render(); }
    if (hit('[data-payment="start"]')) { if (validateOrder()) navigate("payment"); return; }
    if ((el = hit("[data-submit]"))) return void submitOrder(el.dataset.submit === "claimed");
    if ((el = hit("[data-reorder]"))) return reorder(el.dataset.reorder);
    if ((el = hit("[data-track]"))) return trackOrder(el.dataset.track);
  });

  document.addEventListener("input", (e) => {
    const t = e.target;
    switch (t.id) {
      case "header-search":
      case "search-input-menu": return onSearch(t.value);
      case "customer-name-input": state.customerName = t.value; break;
      case "customer-whatsapp-input": state.whatsapp = t.value; break;
      case "pickup-time-input": state.pickupTime = t.value; break;
      case "order-note-input": state.orderNote = t.value; return;
      case "faq-search": return filterFaq(t.value);
      default: return;
    }
    persist();
  });

  document.addEventListener("submit", (e) => {
    const f = e.target;
    if (f.id === "auth-form") { e.preventDefault(); return void submitAuth(f); }
    if (f.id === "profile-form") { e.preventDefault(); return void saveProfile(f); }
    if (f.id === "forgot-form") { e.preventDefault(); return void submitForgot(f); }
    if (f.id === "password-form") { e.preventDefault(); return void submitPassword(f); }
    if (f.id === "contact-form") { e.preventDefault(); return void submitContact(f); }
    if (f.id === "review-form") { e.preventDefault(); return void submitReview(f); }
    if (f.id === "lookup-form") { e.preventDefault(); return submitLookup(f); }
  });

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "table-number-input") { state.tableNumber = t.value; persist(); renderHeader(); }
    else if (t.name === "payment-method") { state.payment = t.value; persist(); }
    else if (t.id === "pickup-time-input") { state.pickupTime = t.value; persist(); }
    else if (t.dataset && t.dataset.pref) savePref(t.dataset.pref, t.checked, t);
    else if (t.matches && (t.matches("[data-extra]") || t.matches('input[name="spicy-level"]'))) updateModalTotal();
  });

  document.addEventListener("keydown", (e) => {
    if (!modalRoot.innerHTML) return;
    if (e.key === "Escape") {
      if (modalRoot.querySelector("[data-mode-modal]")) return dismissModeModal();
      return closeModal();
    }
    if (e.key === "Tab") { // jaga fokus tetap di dalam modal
      const f = [...modalRoot.querySelectorAll("button:not([disabled]), input, textarea, select, [tabindex]")].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  // menu / pengaturan berubah (admin, pesanan lain, atau tab lain)
  Store.on("menu", () => {
    if (!state.ready || state.submitting) return;
    syncData();
    if (pruneCart()) { persist(); showToast("Stok atau menu berubah, keranjang sudah disesuaikan."); }
    softRender();
  });
  Store.on("settings", () => {
    if (!state.ready) return;
    syncData();
    softRender();
  });
  // masuk/keluar dari tab lain, atau setelah klik link konfirmasi email
  Store.on("customer", () => {
    if (!state.ready || state.authBusy) return;
    const was = state.customer ? state.customer.id : "";
    state.customer = Store.customer();
    const now = state.customer ? state.customer.id : "";
    if (was === now) return;
    state.memberOrders = null;
    state.historyFresh = false;
    if (now && AUTH_VIEWS.includes(state.currentView)) return navigate(state.afterAuth || "account");
    softRender();
  });

  /* =====================================================================
     Mulai
     ===================================================================== */
  /** QR meja: index.html?meja=5 → langsung mode makan di tempat, meja 5. */
  function applyTableFromUrl() {
    const params = new URLSearchParams(location.search);
    if (!params.has("meja")) return;
    const n = Number(params.get("meja"));
    if (Number.isInteger(n) && n >= 1 && n <= settings.tableCount) {
      state.orderMode = "dinein";
      state.tableNumber = String(n);
      state.modeChosen = true;
      persist();
      setTimeout(() => showToast(state.customer
        ? `Halo${firstName() ? ` ${firstName()}` : ""}, kamu di Meja ${n}. Selamat memesan!`
        : `Selamat datang di Meja ${n}! Langsung pesan aja, nggak perlu daftar.`), 300);
    } else {
      setTimeout(() => showToast("Nomor meja di QR tidak dikenali. Pilih meja secara manual ya."), 300);
    }
    history.replaceState(null, "", location.pathname + location.hash);
  }

  async function boot() {
    mainView.innerHTML = `<div class="page"><div class="empty-state"><p>Memuat menu...</p></div></div>`;
    try {
      await Store.init();
    } catch (e) {
      console.error(e);
      mainView.innerHTML = `
        <div class="page"><div class="empty-state">
          <div class="emoji" aria-hidden="true">📡</div>
          <h3>Menu belum bisa dimuat</h3>
          <p>${esc(e.message || "Periksa koneksi internet kamu.")}</p>
          <button class="primary-btn" data-retry>Coba Lagi</button>
        </div></div>`;
      return;
    }
    syncData();
    state.customer = Store.customer();
    if (state.customer) { // member: isi profil untuk checkout kalau masih kosong
      state.customerName = state.customerName || state.customer.name;
      state.whatsapp = state.whatsapp || state.customer.whatsapp;
    }
    applyTableFromUrl();
    pruneCart();
    state.ready = true;
    Promise.resolve().then(() => Store.trackVisit()).catch(() => {}); // statistik pengunjung harian (tanpa identitas)
    // dibuka dari link email reset password → langsung minta password baru
    const redirect = Store.takeAuthRedirect();
    if (redirect.recovery && state.customer) {
      state.recovering = true;
      history.replaceState(null, "", location.pathname + location.search + "#sandi");
      return applyView("sandi");
    }
    if (redirect.error) {
      setTimeout(() => showToast(redirect.error), 300);
      if (!state.customer) { history.replaceState(null, "", location.pathname + location.search + "#lupa"); return applyView("lupa"); }
    }
    applyView(viewFromHash());
  }

  boot();
})();
