/* =====================================================================
   store.js: satu pintu untuk semua data (menu, pengaturan, pesanan).

   Dua implementasi dengan fungsi yang sama:
   - LocalStore    → localStorage (default, tanpa server)
   - SupabaseStore → database Supabase + realtime (kalau js/config.js diisi)

   Halaman pelanggan & admin hanya memanggil window.WarjoStore.*
   ===================================================================== */
(function (W) {
  "use strict";
  const J = W.Warjo;
  const cfg = W.WARJO_CONFIG || {};
  const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";

  function emitter() {
    const map = {};
    return {
      on(kind, cb) { (map[kind] = map[kind] || new Set()).add(cb); return () => map[kind].delete(cb); },
      emit(kind) { (map[kind] || []).forEach((cb) => { try { cb(); } catch (e) { console.error(e); } }); }
    };
  }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  /** Bentuk standar satu item menu (membersihkan data lama/rusak). */
  function normItem(m, i = 0) {
    return {
      id: String(m.id),
      name: String(m.name || "").trim(),
      category: String(m.category || "Lainnya").trim(),
      price: Math.max(0, Math.round(Number(m.price) || 0)),
      image: m.image || "img/logo-warjo.png",
      badge: m.badge || "",
      description: m.description || "",
      tags: Array.isArray(m.tags) ? m.tags.map(String) : [],
      stock: Math.max(0, Math.floor(Number(m.stock) || 0)),
      active: m.active !== false,
      discountPercent: Math.min(100, Math.max(0, Math.round(Number(m.discountPercent) || 0))),
      discountUntil: m.discountUntil || "",
      extras: Array.isArray(m.extras)
        ? m.extras.filter((e) => e && String(e.label || "").trim()).map((e) => ({ label: String(e.label).trim(), price: Math.max(0, Math.round(Number(e.price) || 0)) }))
        : [],
      sort: Number.isFinite(Number(m.sort)) ? Number(m.sort) : i
    };
  }
  const sortMenu = (list) => list.slice().sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const nextSort = (list) => Math.max(-1, ...list.map((m) => m.sort)) + 1;

  /* =================================================================
     Mode lokal
     ================================================================= */
  function createLocalStore() {
    const K = {
      menu: "warjo_menu", orders: "warjo_orders", settings: "warjo_settings", pin: "warjo_admin_pin", schema: "warjo_schema", session: "warjo_admin",
      customers: "warjo_customers", customer: "warjo_customer",
      users: "warjo_admin_users", expenses: "warjo_expenses", contacts: "warjo_crm", messages: "warjo_messages", reviews: "warjo_reviews", visits: "warjo_visits"
    };
    const ev = emitter();
    const read = (k, fallback) => {
      try { const raw = localStorage.getItem(k); return raw == null ? fallback : JSON.parse(raw); } catch (e) { return fallback; }
    };
    const write = (k, v) => {
      try { localStorage.setItem(k, JSON.stringify(v)); }
      catch (e) { throw new Error("Penyimpanan browser penuh atau diblokir (mode private?). Coba pakai gambar yang lebih kecil."); }
    };
    let menu = [];
    let settings = J.mergeSettings(null);

    /** Bawa data dari versi lama (sebelum audit) supaya perubahan admin tidak hilang. */
    function migrate() {
      if (read(K.schema, 0) >= 3) return;
      const seed = W.WARJO_SEED_MENU || [];
      const old = read(K.menu, null);
      if (Array.isArray(old)) {
        write(K.menu, old.map((m, i) => {
          const s = seed.find((x) => x.id === m.id);
          let image = m.image || "";
          if (image === "img/Warjo_Logo.png") image = "img/logo-warjo.png";
          else if (s && (/^img\/[^/]+$/.test(image) || image.includes("pesanwarjo.com"))) image = s.image;
          const isPromo = m.id === "nasi-goreng";
          return normItem({ ...m, image, discountPercent: isPromo ? 30 : 0, discountUntil: isPromo ? "2026-12-31" : "" }, i);
        }));
      }
      const oldOrders = read(K.orders, null);
      if (Array.isArray(oldOrders)) {
        write(K.orders, oldOrders.map((o) => ({
          paymentStatus: J.isDigital(o.payment) ? "claimed" : "unpaid", accessToken: J.uid() + J.uid(), estimateMinutes: 12, ...o
        })));
      }
      ["warjo_menu_v", "warjo_history"].forEach((k) => localStorage.removeItem(k));
      write(K.schema, 3);
    }

    function load() {
      const m = read(K.menu, null);
      if (m === null) { // belum pernah ada data → isi menu awal (menu kosong [] dibiarkan kosong)
        menu = (W.WARJO_SEED_MENU || []).map(normItem);
        write(K.menu, menu);
      } else {
        menu = Array.isArray(m) ? m.map(normItem) : [];
      }
      settings = J.mergeSettings(read(K.settings, null));
    }

    // perubahan dari tab lain (admin ↔ pelanggan di browser yang sama)
    W.addEventListener("storage", (e) => {
      if (e.key === K.menu) { load(); ev.emit("menu"); }
      else if (e.key === K.settings) { load(); ev.emit("settings"); }
      else if (e.key === K.orders) ev.emit("orders");
      else if (e.key === K.customer || e.key === K.customers) ev.emit("customer");
      else if (e.key === K.messages) ev.emit("messages");
      else if (e.key === K.reviews) ev.emit("reviews");
      else if (e.key === null) { load(); ev.emit("menu"); ev.emit("settings"); ev.emit("orders"); ev.emit("customer"); }
    });

    const readList = (k) => { const v = read(k, []); return Array.isArray(v) ? v : []; };
    const readOrders = () => readList(K.orders);

    /* ----- pengguna admin (mode lokal: PIN per orang, peran owner/kasir/dapur) ----- */
    const pinHash = (pin) => J.sha256("warjo:" + pin);
    function readUsers() {
      const u = readList(K.users);
      if (u.length) return u;
      const legacy = read(K.pin, null); // versi lama: satu PIN → jadi akun Pemilik
      if (!legacy) return [];
      const owner = [{ id: "a_owner", name: "Pemilik", role: "owner", pinHash: legacy }];
      write(K.users, owner);
      if (sessionStorage.getItem(K.session) === "1") sessionStorage.setItem(K.session, "a_owner");
      return owner;
    }
    const meRaw = () => { const id = sessionStorage.getItem(K.session); return id ? readUsers().find((u) => u.id === id) || null : null; };
    /** Tolak aksi yang tidak diizinkan untuk peran yang sedang login (padanan RLS di mode Supabase). */
    function need(perm) {
      const me = meRaw();
      if (!me) throw new Error("Sesi admin berakhir. Silakan masuk lagi.");
      if (!J.can(me.role, perm)) throw new Error(`Peran ${J.ROLES[me.role].label} tidak boleh melakukan ini.`);
    }
    const saveMenu = (list) => { write(K.menu, list); menu = list.map(normItem); ev.emit("menu"); };
    const findOrder = (orders, num) => {
      const o = orders.find((x) => x.orderNumber === num);
      if (!o) throw new Error("Pesanan tidak ditemukan.");
      return o;
    };

    /* ----- akun pelanggan (demo: disimpan di browser ini) ----- */
    const emailKey = (e) => String(e || "").trim().toLowerCase();
    const readCustomers = () => { const c = read(K.customers, {}); return c && typeof c === "object" && !Array.isArray(c) ? c : {}; };
    const passHash = (email, pw) => J.sha256(`warjo-pelanggan:${email}:${pw}`);
    const publicCustomer = (c) => (c ? { id: c.id, email: c.email, name: c.name, whatsapp: c.whatsapp, favorites: Array.isArray(c.favorites) ? c.favorites : [], prefs: J.normPrefs(c.prefs) } : null);
    function rawCustomer() {
      const id = read(K.customer, null);
      return id ? Object.values(readCustomers()).find((c) => c.id === id) || null : null;
    }

    return {
      mode: "local",
      authKind: "pin",
      async init() { migrate(); load(); },
      async refresh() { load(); ev.emit("menu"); ev.emit("settings"); },
      menuAll: () => sortMenu(menu),
      settings: () => settings,
      on: ev.on,
      watchOrders() {},

      async placeOrder(input) {
        load();
        const now = new Date();
        const err = J.validateOrderInput(input, settings, now);
        if (err) throw new Error(err);
        const byId = (id) => menu.find((m) => m.id === id && m.active);
        const need = {};
        for (const l of input.items) {
          const m = byId(l.itemId);
          if (!m) throw new Error("Ada menu di keranjang yang sudah tidak tersedia.");
          if (!Number.isInteger(l.quantity) || l.quantity < 1) throw new Error("Jumlah pesanan tidak valid.");
          for (const x of l.extras || []) {
            if (!J.extrasOf(m).some((e) => e.label === x)) throw new Error(`Extra "${x}" untuk ${m.name} sudah tidak tersedia.`);
          }
          need[m.id] = (need[m.id] || 0) + l.quantity;
        }
        for (const id in need) {
          const m = byId(id);
          if (m.stock < need[id]) throw new Error(`Stok ${m.name} tinggal ${m.stock}.`);
        }

        const priced = J.priceLines(input.items, byId, settings, input.voucher, now);
        const orders = readOrders();
        const prefix = J.orderNumber(now, 0).slice(0, -3);
        const seq = 1 + Math.max(0, ...orders.filter((o) => String(o.orderNumber).startsWith(prefix)).map((o) => parseInt(o.orderNumber.slice(prefix.length), 10) || 0));
        const active = orders.filter((o) => J.isActiveStatus(o.status)).length;
        const cust = rawCustomer();
        const order = {
          orderNumber: J.orderNumber(now, seq),
          accessToken: J.uid() + J.uid(),
          customerId: cust ? cust.id : "",
          member: !!cust,
          mode: input.mode,
          tableNumber: input.mode === "dinein" ? String(Number(input.tableNumber)) : "",
          customer: String(input.customer || "").trim().slice(0, 60),
          whatsapp: String(input.whatsapp || "").trim().slice(0, 20),
          pickupTime: input.mode === "takeaway" ? input.pickupTime : "",
          payment: input.payment,
          paymentStatus: J.isDigital(input.payment) && input.paymentClaimed ? "claimed" : "unpaid",
          note: String(input.note || "").trim().slice(0, 300),
          items: priced.lines.map((l) => ({
            id: l.item.id, name: l.item.name, qty: l.quantity,
            spicy: J.isSpicyCategory(settings, l.item.category) ? l.spicy || "Tidak Pedas" : "Tidak Pedas",
            note: String(l.note || "").slice(0, 200), extras: l.extras || [], price: l.unit, disc: l.cut
          })),
          subtotal: priced.subtotal,
          discount: priced.promo + priced.voucher,
          voucher: priced.voucherCode,
          fee: priced.fee,
          total: priced.total,
          estimateMinutes: J.estimateMinutes(settings, active),
          status: 0,
          createdAt: now.getTime()
        };
        const nextMenu = menu.map((m) => (need[m.id] ? { ...m, stock: m.stock - need[m.id] } : m));
        write(K.orders, [...orders, order]);
        try { saveMenu(nextMenu); } catch (e) { write(K.orders, orders); throw e; }
        ev.emit("orders");
        return order;
      },

      async getOrder(num, token) {
        const o = readOrders().find((x) => x.orderNumber === num);
        return o && o.accessToken === token ? o : null;
      },

      /* ----- akun pelanggan ----- */
      customer: () => publicCustomer(rawCustomer()),
      async customerSignUp(p) {
        const err = J.validateSignUp(p);
        if (err) throw new Error(err);
        const all = readCustomers();
        const email = emailKey(p.email);
        if (all[email]) throw new Error("Email ini sudah terdaftar. Silakan masuk.");
        const c = {
          id: "c_" + J.uid() + J.uid(), email, name: String(p.name).trim().slice(0, 60), whatsapp: String(p.whatsapp).trim().slice(0, 20),
          favorites: [], passHash: await passHash(email, p.password), createdAt: Date.now()
        };
        write(K.customers, { ...all, [email]: c });
        write(K.customer, c.id);
        return { customer: publicCustomer(c), needsConfirm: false };
      },
      async customerSignIn({ email, password }) {
        const c = readCustomers()[emailKey(email)];
        if (!c || c.passHash !== (await passHash(emailKey(email), password))) throw new Error("Email atau password salah.");
        write(K.customer, c.id);
        return publicCustomer(c);
      },
      async customerSignOut() { localStorage.removeItem(K.customer); },
      /** Mode lokal tidak bisa kirim email: verifikasi pakai nomor WhatsApp yang didaftarkan (demo). */
      resetByEmail: false,
      takeAuthRedirect: () => ({}),
      async customerResetPassword({ email, whatsapp, password, confirm }) {
        const err = !J.validEmail(email) ? "Alamat email belum valid." : !J.validWhatsapp(whatsapp) ? "Nomor WhatsApp belum valid (contoh: 08123456789)." : J.validateNewPassword({ password, confirm });
        if (err) throw new Error(err);
        const all = readCustomers();
        const c = all[emailKey(email)];
        if (!c || J.waNumber(c.whatsapp) !== J.waNumber(whatsapp)) throw new Error("Email atau nomor WhatsApp tidak cocok dengan akun mana pun.");
        write(K.customers, { ...all, [c.email]: { ...c, passHash: await passHash(c.email, password) } });
        write(K.customer, c.id);
        return publicCustomer(c);
      },
      async customerChangePassword({ password, confirm }) {
        const err = J.validateNewPassword({ password, confirm });
        if (err) throw new Error(err);
        const c = rawCustomer();
        if (!c) throw new Error("Silakan masuk dulu.");
        write(K.customers, { ...readCustomers(), [c.email]: { ...c, passHash: await passHash(c.email, password) } });
      },
      async customerUpdate(patch) {
        const c = rawCustomer();
        if (!c) throw new Error("Silakan masuk dulu.");
        const next = { ...c };
        if ("name" in patch || "whatsapp" in patch) {
          const p = { name: "name" in patch ? patch.name : c.name, whatsapp: "whatsapp" in patch ? patch.whatsapp : c.whatsapp };
          const err = J.validateProfile(p);
          if (err) throw new Error(err);
          next.name = String(p.name).trim().slice(0, 60);
          next.whatsapp = String(p.whatsapp).trim().slice(0, 20);
        }
        if ("favorites" in patch) next.favorites = [...new Set(patch.favorites.map(String))].slice(0, 200);
        if ("prefs" in patch) next.prefs = J.normPrefs(patch.prefs);
        write(K.customers, { ...readCustomers(), [c.email]: next });
        return publicCustomer(next);
      },
      async customerOrders() {
        const c = rawCustomer();
        if (!c) return [];
        return readOrders().filter((o) => o.customerId === c.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
      },
      /** Sambungkan pesanan tamu di perangkat ini ke akun (butuh nomor + token pesanan). */
      async claimOrders(list) {
        const c = rawCustomer();
        if (!c || !list.length) return 0;
        const orders = readOrders();
        let n = 0;
        list.forEach(({ orderNumber, accessToken }) => {
          const o = orders.find((x) => x.orderNumber === orderNumber && x.accessToken === accessToken && !x.customerId);
          if (o) { o.customerId = c.id; o.member = true; n++; }
        });
        if (n) { write(K.orders, orders); ev.emit("orders"); }
        return n;
      },

      /* ----- halaman pelanggan: kontak, ulasan, lacak, pengunjung ----- */
      async sendMessage(p) {
        const err = J.validateMessage(p);
        if (err) throw new Error(err);
        const list = readList(K.messages);
        list.push({ id: "m_" + J.uid(), name: String(p.name).trim().slice(0, 60), contact: String(p.contact).trim().slice(0, 120), message: String(p.message).trim().slice(0, 1000), status: "baru", createdAt: Date.now() });
        write(K.messages, list.slice(-500));
        ev.emit("messages");
      },
      async listReviews() { return readList(K.reviews).filter((r) => r.visible !== false).sort((a, b) => b.createdAt - a.createdAt); },
      async addReview(p) {
        const c = rawCustomer();
        if (!c) throw new Error("Masuk dulu untuk menulis ulasan.");
        const err = J.validateReview(p);
        if (err) throw new Error(err);
        const item = menu.find((m) => m.id === p.itemId);
        const list = readList(K.reviews);
        list.push({ id: "r_" + J.uid(), customerId: c.id, name: c.name, itemId: item ? item.id : "", itemName: item ? item.name : "", rating: Math.round(+p.rating), text: String(p.text).trim().slice(0, 500), visible: true, createdAt: Date.now() });
        write(K.reviews, list);
        ev.emit("reviews");
      },
      /** Lacak tanpa token: nomor pesanan + nomor WA (atau nomor meja untuk makan di tempat). Token tidak ikut dikirim. */
      async trackOrder(num, verify) {
        const o = readOrders().find((x) => x.orderNumber === String(num || "").trim().toUpperCase());
        if (!o || !J.trackMatches(o, verify)) return null;
        const { accessToken, customerId, whatsapp, ...safe } = o; // tanpa token & nomor WA
        return safe;
      },
      async trackVisit() {
        if (sessionStorage.getItem("warjo_visit")) return;
        sessionStorage.setItem("warjo_visit", "1");
        const v = read(K.visits, {});
        const day = J.dayKey(new Date());
        write(K.visits, { ...(v && typeof v === "object" ? v : {}), [day]: ((v && v[day]) || 0) + 1 });
      },

      /* ----- admin: login & pengguna (RBAC) ----- */
      async hasPin() { return readUsers().length > 0; },
      async setPin(pin) {
        if (readUsers().length) throw new Error("PIN sudah dibuat.");
        const u = { id: "a_" + J.uid(), name: "Pemilik", role: "owner", pinHash: await pinHash(pin) };
        write(K.users, [u]);
        sessionStorage.setItem(K.session, u.id);
      },
      async login({ pin }) {
        const h = await pinHash(pin);
        const u = readUsers().find((x) => x.pinHash === h);
        if (!u) throw new Error("PIN salah. Coba lagi.");
        sessionStorage.setItem(K.session, u.id);
      },
      async changePin(oldPin, newPin) {
        const me = meRaw();
        if (!me || me.pinHash !== (await pinHash(oldPin))) throw new Error("PIN lama salah.");
        const h = await pinHash(newPin);
        if (readUsers().some((x) => x.id !== me.id && x.pinHash === h)) throw new Error("PIN ini sudah dipakai pengguna lain. Pilih PIN lain.");
        write(K.users, readUsers().map((x) => (x.id === me.id ? { ...x, pinHash: h } : x)));
      },
      async session() { return !!meRaw(); },
      async logout() { sessionStorage.removeItem(K.session); },
      me() { const u = meRaw(); return u ? { id: u.id, name: u.name, role: u.role, email: "" } : null; },
      async listAdmins() {
        need("users");
        return readUsers().map((u) => ({ id: u.id, name: u.name, role: u.role, email: "" }));
      },
      async saveAdmin(a) {
        need("users");
        const users = readUsers();
        const name = String(a.name || "").trim().slice(0, 40);
        if (!name) throw new Error("Isi nama pengguna.");
        if (!J.ROLES[a.role]) throw new Error("Pilih peran.");
        const existing = users.find((u) => u.id === a.id);
        if (!existing && String(a.pin || "").length < 6) throw new Error("PIN minimal 6 karakter.");
        if (a.pin && String(a.pin).length < 6) throw new Error("PIN minimal 6 karakter.");
        const h = a.pin ? await pinHash(a.pin) : existing.pinHash;
        if (users.some((u) => u.id !== a.id && u.pinHash === h)) throw new Error("PIN ini sudah dipakai pengguna lain. Pilih PIN lain.");
        const next = existing
          ? users.map((u) => (u.id === a.id ? { ...u, name, role: a.role, pinHash: h } : u))
          : [...users, { id: "a_" + J.uid(), name, role: a.role, pinHash: h }];
        if (!next.some((u) => u.role === "owner")) throw new Error("Harus ada minimal satu Pemilik.");
        write(K.users, next);
      },
      async removeAdmin(id) {
        need("users");
        const me = meRaw();
        if (me && me.id === id) throw new Error("Tidak bisa menghapus akun sendiri.");
        const next = readUsers().filter((u) => u.id !== id);
        if (!next.some((u) => u.role === "owner")) throw new Error("Harus ada minimal satu Pemilik.");
        write(K.users, next);
      },

      async listOrders() { return readOrders().slice().sort((a, b) => b.createdAt - a.createdAt); },
      async updateOrder(num, patch) {
        need("orders");
        if ("paymentStatus" in patch) need("orders.pay");
        const orders = readOrders();
        const o = findOrder(orders, num);
        if ("status" in patch) {
          if (o.status === J.CANCELLED) throw new Error("Pesanan ini sudah dibatalkan.");
          o.status = Math.max(0, Math.min(J.DONE, patch.status));
        }
        if ("paymentStatus" in patch) {
          o.paymentStatus = patch.paymentStatus;
          o.paidAt = patch.paymentStatus === "paid" ? Date.now() : null;
        }
        write(K.orders, orders);
        ev.emit("orders");
      },
      async cancelOrder(num) {
        need("orders.cancel");
        load();
        const orders = readOrders();
        const o = findOrder(orders, num);
        if (!J.isActiveStatus(o.status)) throw new Error("Hanya pesanan yang belum selesai yang bisa dibatalkan.");
        const back = {};
        o.items.forEach((i) => (back[i.id] = (back[i.id] || 0) + i.qty));
        o.status = J.CANCELLED;
        write(K.orders, orders);
        saveMenu(menu.map((m) => (back[m.id] ? { ...m, stock: m.stock + back[m.id] } : m)));
        ev.emit("orders");
      },
      async deleteOrder(num) {
        need("orders.delete");
        write(K.orders, readOrders().filter((o) => o.orderNumber !== num));
        ev.emit("orders");
      },

      async saveMenuItem(item) {
        need("menu.edit");
        load();
        const n = normItem(item);
        const i = menu.findIndex((m) => m.id === n.id);
        const next = menu.slice();
        if (i >= 0) next[i] = { ...n, sort: menu[i].sort };
        else next.push({ ...n, sort: nextSort(menu) });
        saveMenu(next);
      },
      /** Kasir & dapur hanya boleh mengubah stok dan tampil/sembunyi. */
      async patchMenuItem(id, patch) {
        need(Object.keys(patch).every((k) => k === "stock" || k === "active") ? "menu" : "menu.edit");
        load();
        saveMenu(menu.map((m) => (m.id === id ? normItem({ ...m, ...patch }) : m)));
      },
      async deleteMenuItem(id) { need("menu.edit"); load(); saveMenu(menu.filter((m) => m.id !== id)); },
      async replaceMenu(list) { need("menu.edit"); saveMenu(list.map(normItem)); },
      /** Ganti nama kategori di semua menu sekaligus (dipakai tab Kategori). */
      async renameCategory(from, to) {
        need("categories");
        load();
        saveMenu(menu.map((m) => (m.category === from ? { ...m, category: to } : m)));
      },
      async saveSettings(s) {
        need("settings");
        const merged = J.mergeSettings(s);
        write(K.settings, merged);
        settings = merged;
        ev.emit("settings");
      },

      /* ----- keuangan ----- */
      async listExpenses() { need("finance"); return readList(K.expenses).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt)); },
      async saveExpense(e) {
        need("finance");
        const err = J.validateExpense(e);
        if (err) throw new Error(err);
        const list = readList(K.expenses);
        const row = { id: e.id || "x_" + J.uid(), date: e.date, category: String(e.category).trim().slice(0, 40), note: String(e.note || "").trim().slice(0, 200), amount: Math.round(+e.amount), createdAt: Date.now() };
        const i = list.findIndex((x) => x.id === row.id);
        if (i >= 0) list[i] = { ...list[i], ...row, createdAt: list[i].createdAt }; else list.push(row);
        write(K.expenses, list);
      },
      async deleteExpense(id) { need("finance"); write(K.expenses, readList(K.expenses).filter((x) => x.id !== id)); },

      /* ----- pelanggan & CRM ----- */
      async listCustomers() {
        need("customers");
        return Object.values(readCustomers()).map((c) => ({ id: c.id, email: c.email, name: c.name, whatsapp: c.whatsapp, prefs: c.prefs || {}, createdAt: c.createdAt || 0 }));
      },
      async deleteCustomer(id) {
        need("customers.delete");
        const all = readCustomers();
        const c = Object.values(all).find((x) => x.id === id);
        if (!c) throw new Error("Akun tidak ditemukan.");
        delete all[c.email];
        write(K.customers, all);
        write(K.orders, readOrders().map((o) => (o.customerId === id ? { ...o, customerId: "", member: false } : o)));
        if (read(K.customer, null) === id) localStorage.removeItem(K.customer);
      },
      async listContacts() { need("customers"); return readList(K.contacts); },
      async saveContact(c) {
        need("customers");
        const err = J.validateContact(c);
        if (err) throw new Error(err);
        const key = J.contactKey(c);
        const list = readList(K.contacts);
        const i = list.findIndex((x) => x.key === key);
        const row = { key, name: String(c.name || "").trim().slice(0, 60), whatsapp: String(c.whatsapp || "").trim().slice(0, 20), email: String(c.email || "").trim().slice(0, 120), tags: String(c.tags || "").trim().slice(0, 100), notes: Array.isArray(c.notes) ? c.notes.slice(-100) : [] };
        if (i >= 0) list[i] = { ...list[i], ...row }; else list.push({ ...row, createdAt: Date.now() });
        write(K.contacts, list);
        return key;
      },
      async deleteContact(key) { need("customers"); write(K.contacts, readList(K.contacts).filter((x) => x.key !== key)); },
      async listMessages() { need("customers"); return readList(K.messages).sort((a, b) => b.createdAt - a.createdAt); },
      async updateMessage(id, patch) { need("customers"); write(K.messages, readList(K.messages).map((m) => (m.id === id ? { ...m, status: patch.status } : m))); },
      async deleteMessage(id) { need("customers"); write(K.messages, readList(K.messages).filter((m) => m.id !== id)); },
      async listAllReviews() { need("customers"); return readList(K.reviews).sort((a, b) => b.createdAt - a.createdAt); },
      async updateReview(id, patch) { need("customers"); write(K.reviews, readList(K.reviews).map((r) => (r.id === id ? { ...r, visible: !!patch.visible } : r))); ev.emit("reviews"); },
      async deleteReview(id) { need("customers"); write(K.reviews, readList(K.reviews).filter((r) => r.id !== id)); ev.emit("reviews"); },
      async visitStats() { const v = read(K.visits, {}); return v && typeof v === "object" ? v : {}; }
    };
  }

  /* =================================================================
     Mode Supabase
     ================================================================= */
  function createSupabaseStore() {
    const ev = emitter();
    let sb = null;
    let menu = [];
    let settings = J.mergeSettings(null);
    let ordersChannel = null;
    let cust = null; // pelanggan yang sedang masuk (hanya di halaman pelanggan)
    let authRedirect = {}; // hasil membuka link dari email (lihat init)

    const fromMenuRow = (r) => normItem({
      id: r.id, name: r.name, category: r.category, price: r.price, image: r.image, badge: r.badge, description: r.description,
      tags: r.tags, stock: r.stock, active: r.active, discountPercent: r.discount_percent, discountUntil: r.discount_until || "",
      extras: r.extras, sort: r.sort
    });
    const toMenuRow = (m) => ({
      id: m.id, name: m.name, category: m.category, price: m.price, image: m.image, badge: m.badge, description: m.description,
      tags: m.tags, stock: m.stock, active: m.active, discount_percent: m.discountPercent, discount_until: m.discountUntil || null,
      extras: m.extras, sort: m.sort
    });
    const fromOrderRow = (r) => ({
      orderNumber: r.order_number, accessToken: r.access_token, mode: r.mode, tableNumber: r.table_number, customer: r.customer,
      whatsapp: r.whatsapp, pickupTime: r.pickup_time, payment: r.payment, paymentStatus: r.payment_status, note: r.note,
      items: r.items || [], subtotal: r.subtotal, discount: r.discount, voucher: r.voucher, fee: r.fee, total: r.total,
      estimateMinutes: r.estimate_minutes, status: r.status, member: !!r.customer_id, customerId: r.customer_id || "",
      paidAt: r.paid_at ? new Date(r.paid_at).getTime() : null, createdAt: new Date(r.created_at).getTime()
    });
    const fail = (error) => {
      if (!error) return;
      const msg = String(error.message || error);
      throw new Error(/fetch|network/i.test(msg) ? "Tidak bisa terhubung ke server. Cek koneksi internet." : msg);
    };

    async function fetchMenu() {
      const { data, error } = await sb.from("menu_items").select("*").order("sort").order("name");
      fail(error);
      menu = data.map(fromMenuRow);
    }
    async function fetchSettings() {
      const { data, error } = await sb.from("settings").select("data").eq("id", 1).maybeSingle();
      fail(error);
      settings = J.mergeSettings(data && data.data);
    }
    let adminMe = null; // { id, name, role, email } admin yang sedang login
    async function isAdmin() {
      const { data: u } = await sb.auth.getUser();
      if (!u || !u.user) return false;
      const { data } = await sb.from("admins").select("user_id, name, role").eq("user_id", u.user.id).maybeSingle();
      adminMe = data ? { id: data.user_id, name: data.name || u.user.email, role: J.ROLES[data.role] ? data.role : "owner", email: u.user.email } : null;
      return !!data;
    }
    /** Ambil data lewat fungsi/tabel dan ubah error jadi pesan yang bisa dibaca. */
    async function rpc(name, args) {
      const { data, error } = await sb.rpc(name, args);
      fail(error);
      return data;
    }
    const ms = (t) => (t ? new Date(t).getTime() : 0);
    const fromReviewRow = (r) => ({
      id: r.id, customerId: r.customer_id, name: r.name, itemId: r.item_id, itemName: r.item_name, rating: r.rating, text: r.text,
      visible: r.visible, createdAt: ms(r.created_at)
    });
    /** Pesan error Supabase Auth → bahasa pelanggan. */
    function authMsg(error) {
      const m = String((error && error.message) || error);
      if (/invalid login/i.test(m)) return "Email atau password salah.";
      if (/not confirmed/i.test(m)) return "Email belum dikonfirmasi. Buka link di email dari kami dulu, lalu masuk lagi.";
      if (/already registered|already exists/i.test(m)) return "Email ini sudah terdaftar. Silakan masuk.";
      if (/at least|weak/i.test(m)) return "Password terlalu lemah (minimal 6 karakter).";
      if (/different from the old|same.*password/i.test(m)) return "Password baru harus beda dari password lama.";
      if (/session.*missing|not authenticated|jwt/i.test(m)) return "Sesi sudah berakhir. Minta link reset baru atau masuk lagi.";
      if (/for security purposes|seconds/i.test(m)) return "Tunggu sekitar 1 menit sebelum minta link lagi.";
      if (/rate limit|too many/i.test(m)) return "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.";
      if (/signups? not allowed|disabled/i.test(m)) return "Pendaftaran sedang ditutup oleh Warjo.";
      if (/fetch|network/i.test(m)) return "Tidak bisa terhubung ke server. Cek koneksi internet.";
      return m;
    }
    async function loadCustomer() {
      const { data } = await sb.auth.getSession();
      const u = data.session && data.session.user;
      if (!u) { cust = null; return; }
      const { data: row, error } = await sb.from("customers").select("*").eq("id", u.id).maybeSingle();
      fail(error);
      const meta = u.user_metadata || {};
      cust = {
        id: u.id, email: u.email,
        name: row ? row.name : String(meta.name || ""),
        whatsapp: row ? row.whatsapp : String(meta.whatsapp || ""),
        favorites: row && Array.isArray(row.favorites) ? row.favorites : [],
        prefs: J.normPrefs(row && row.prefs)
      };
      if (!row) { // cadangan kalau trigger pembuat profil belum terpasang
        const ins = await sb.from("customers").insert({ id: u.id, name: cust.name.slice(0, 60), whatsapp: cust.whatsapp.slice(0, 20) });
        if (ins.error) console.error(ins.error);
      }
    }

    const refetchMenu = debounce(() => fetchMenu().then(() => ev.emit("menu")).catch(console.error), 300);
    const refetchSettings = debounce(() => fetchSettings().then(() => ev.emit("settings")).catch(console.error), 300);
    const emitOrders = debounce(() => ev.emit("orders"), 300);

    return {
      mode: "supabase",
      authKind: "email",
      /** opts.role: "customer" (index.html) atau "admin" (admin.html). Sesi login keduanya disimpan terpisah. */
      async init(opts = {}) {
        const role = opts.role === "admin" ? "admin" : "customer";
        if (role === "customer") { // dibuka dari link email (reset password / konfirmasi)? baca sebelum supabase-js menghapus hash
          const h = new URLSearchParams(location.hash.replace(/^#/, ""));
          if (h.get("type") === "recovery" && h.get("access_token")) authRedirect.recovery = true;
          if (h.get("error_description")) {
            authRedirect.error = /expired|invalid/i.test(h.get("error_code") + h.get("error_description"))
              ? "Link dari email sudah kedaluwarsa atau sudah dipakai. Minta link baru ya."
              : "Link dari email tidak bisa dipakai: " + h.get("error_description");
            history.replaceState(null, "", location.pathname + location.search);
          }
        }
        if (!W.supabase) await J.loadScript(SUPABASE_CDN);
        // flowType implicit: link email tetap jalan walau dibuka di HP/browser lain
        sb = W.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
          auth: { storageKey: `warjo-${role}-auth`, flowType: "implicit", detectSessionInUrl: role === "customer" }
        });
        await Promise.all([fetchMenu(), fetchSettings()]);
        if (role === "customer") {
          try { await loadCustomer(); } catch (e) { console.error(e); cust = null; }
          // mis. setelah klik link konfirmasi email, atau keluar/masuk di tab lain
          sb.auth.onAuthStateChange((event) => {
            if (!["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED", "PASSWORD_RECOVERY"].includes(event)) return;
            setTimeout(() => loadCustomer().catch(console.error).then(() => ev.emit("customer")), 0);
          });
        }
        sb.channel("warjo-public")
          .on("postgres_changes", { event: "*", schema: "public", table: "menu_items" }, refetchMenu)
          .on("postgres_changes", { event: "*", schema: "public", table: "settings" }, refetchSettings)
          .subscribe();
      },
      async refresh() { await Promise.all([fetchMenu(), fetchSettings()]); ev.emit("menu"); ev.emit("settings"); },
      menuAll: () => sortMenu(menu),
      settings: () => settings,
      on: ev.on,
      watchOrders() {
        if (ordersChannel) return;
        ordersChannel = sb.channel("warjo-orders")
          .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, emitOrders)
          .subscribe();
      },

      async placeOrder(input) {
        const err = J.validateOrderInput(input, settings, new Date());
        if (err) throw new Error(err);
        const { data, error } = await sb.rpc("place_order", {
          p: {
            mode: input.mode, tableNumber: input.tableNumber, customer: input.customer, whatsapp: input.whatsapp,
            pickupTime: input.pickupTime, payment: input.payment, paymentClaimed: !!input.paymentClaimed, note: input.note,
            voucher: input.voucher,
            items: input.items.map((l) => ({ id: l.itemId, qty: l.quantity, extras: l.extras || [], spicy: l.spicy || "Tidak Pedas", note: l.note || "" }))
          }
        });
        fail(error);
        return data;
      },
      async getOrder(num, token) {
        const { data, error } = await sb.rpc("get_order", { num, tok: token });
        fail(error);
        return data || null;
      },

      /* ----- akun pelanggan ----- */
      customer: () => (cust ? { ...cust, favorites: cust.favorites.slice(), prefs: { ...cust.prefs } } : null),
      async customerSignUp(p) {
        const err = J.validateSignUp(p);
        if (err) throw new Error(err);
        const name = String(p.name).trim().slice(0, 60);
        const whatsapp = String(p.whatsapp).trim().slice(0, 20);
        const { data, error } = await sb.auth.signUp({
          email: String(p.email).trim(), password: p.password,
          options: { data: { name, whatsapp }, emailRedirectTo: location.origin + location.pathname }
        });
        if (error) throw new Error(authMsg(error));
        // Supabase tidak memberi error untuk email yang sudah terdaftar (anti-enumerasi), tapi identities-nya kosong
        if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) throw new Error("Email ini sudah terdaftar. Silakan masuk.");
        if (!data.session) return { customer: null, needsConfirm: true };
        await loadCustomer();
        return { customer: this.customer(), needsConfirm: false };
      },
      async customerSignIn({ email, password }) {
        const { error } = await sb.auth.signInWithPassword({ email: String(email || "").trim(), password });
        if (error) throw new Error(authMsg(error));
        await loadCustomer();
        return this.customer();
      },
      async customerSignOut() { await sb.auth.signOut(); cust = null; },
      resetByEmail: true,
      /** Sekali pakai: { recovery: true } kalau halaman dibuka dari link reset password, { error } kalau link-nya gagal. */
      takeAuthRedirect() { const r = { ...authRedirect }; authRedirect = {}; return r; },
      async customerResetRequest(email) {
        if (!J.validEmail(email)) throw new Error("Alamat email belum valid.");
        const { error } = await sb.auth.resetPasswordForEmail(String(email).trim(), { redirectTo: location.origin + location.pathname });
        if (error) throw new Error(authMsg(error));
      },
      async customerChangePassword({ password, confirm }) {
        const err = J.validateNewPassword({ password, confirm });
        if (err) throw new Error(err);
        if (!cust) throw new Error("Sesi sudah berakhir. Minta link reset baru atau masuk lagi.");
        const { error } = await sb.auth.updateUser({ password });
        if (error) throw new Error(authMsg(error));
      },
      async customerUpdate(patch) {
        if (!cust) throw new Error("Silakan masuk dulu.");
        const row = {};
        if ("name" in patch || "whatsapp" in patch) {
          const p = { name: "name" in patch ? patch.name : cust.name, whatsapp: "whatsapp" in patch ? patch.whatsapp : cust.whatsapp };
          const err = J.validateProfile(p);
          if (err) throw new Error(err);
          row.name = String(p.name).trim().slice(0, 60);
          row.whatsapp = String(p.whatsapp).trim().slice(0, 20);
        }
        if ("favorites" in patch) row.favorites = [...new Set(patch.favorites.map(String))].slice(0, 200);
        if ("prefs" in patch) row.prefs = J.normPrefs(patch.prefs);
        const { error } = await sb.from("customers").update(row).eq("id", cust.id);
        fail(error);
        cust = { ...cust, ...row };
        return this.customer();
      },
      async customerOrders() {
        if (!cust) return [];
        const { data, error } = await sb.rpc("my_orders");
        fail(error);
        return Array.isArray(data) ? data : [];
      },
      async claimOrders(list) {
        if (!cust || !list.length) return 0;
        const { data, error } = await sb.rpc("claim_orders", { p: list.slice(0, 50).map((o) => ({ num: o.orderNumber, tok: o.accessToken })) });
        fail(error);
        return data || 0;
      },

      /* ----- admin ----- */
      async login({ email, password }) {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw new Error(/invalid login/i.test(error.message) ? "Email atau password salah." : error.message);
        if (!(await isAdmin())) {
          await sb.auth.signOut();
          throw new Error("Akun ini belum terdaftar sebagai admin (lihat README, langkah Supabase no. 5).");
        }
        await this.refresh();
      },
      async session() {
        const { data } = await sb.auth.getSession();
        if (!data.session) return false;
        const ok = await isAdmin();
        if (ok) await this.refresh();
        return ok;
      },
      async logout() { await sb.auth.signOut(); adminMe = null; },
      async changeMyPassword(pw) {
        const err = J.validatePassword(pw);
        if (err) throw new Error(err);
        const { error } = await sb.auth.updateUser({ password: pw });
        if (error) throw new Error(authMsg(error));
      },
      async hasPin() { return true; },

      async listOrders() {
        const since = new Date(Date.now() - 90 * 864e5).toISOString();
        const { data, error } = await sb.from("orders").select("*").gte("created_at", since).order("created_at", { ascending: false });
        fail(error);
        return data.map(fromOrderRow);
      },
      async updateOrder(num, patch) {
        const row = {};
        if ("status" in patch) row.status = Math.max(0, Math.min(J.DONE, patch.status));
        if ("paymentStatus" in patch) row.payment_status = patch.paymentStatus;
        let q = sb.from("orders").update(row).eq("order_number", num);
        if ("status" in patch) q = q.neq("status", J.CANCELLED);
        const { error } = await q;
        fail(error);
        ev.emit("orders");
      },
      async cancelOrder(num) {
        const { error } = await sb.rpc("cancel_order", { num });
        fail(error);
        ev.emit("orders");
      },
      async deleteOrder(num) {
        const { error } = await sb.from("orders").delete().eq("order_number", num);
        fail(error);
        ev.emit("orders");
      },

      async saveMenuItem(item) {
        const n = normItem(item);
        const existing = menu.find((m) => m.id === n.id);
        n.sort = existing ? existing.sort : nextSort(menu);
        const { error } = await sb.from("menu_items").upsert(toMenuRow(n));
        fail(error);
        await fetchMenu();
        ev.emit("menu");
      },
      async patchMenuItem(id, patch) {
        const m = menu.find((x) => x.id === id);
        if (!m) throw new Error("Menu tidak ditemukan.");
        // stok / tampil saja → kirim kolom itu saja (kasir & dapur hanya boleh mengubah ini, dicek trigger menu_guard)
        const onlyStock = Object.keys(patch).every((k) => k === "stock" || k === "active");
        const n = normItem({ ...m, ...patch });
        const row = onlyStock ? Object.fromEntries(Object.keys(patch).map((k) => [k, n[k]])) : toMenuRow(n);
        const { error } = await sb.from("menu_items").update(row).eq("id", id);
        fail(error);
        await fetchMenu();
        ev.emit("menu");
      },
      async deleteMenuItem(id) {
        const { error } = await sb.from("menu_items").delete().eq("id", id);
        fail(error);
        await fetchMenu();
        ev.emit("menu");
      },
      async replaceMenu(list) {
        const del = await sb.from("menu_items").delete().neq("id", "");
        fail(del.error);
        const ins = await sb.from("menu_items").insert(list.map(normItem).map(toMenuRow));
        fail(ins.error);
        await fetchMenu();
        ev.emit("menu");
      },
      async renameCategory(from, to) {
        const { error } = await sb.from("menu_items").update({ category: to }).eq("category", from);
        fail(error);
        await fetchMenu();
        ev.emit("menu");
      },
      async saveSettings(s) {
        const merged = J.mergeSettings(s);
        const { error } = await sb.from("settings").upsert({ id: 1, data: merged });
        fail(error);
        settings = merged;
        ev.emit("settings");
      },

      /* ----- pengguna admin (RBAC) ----- */
      me: () => (adminMe ? { ...adminMe } : null),
      async listAdmins() {
        const data = await rpc("admin_list");
        return (data || []).map((a) => ({ id: a.user_id, name: a.name, role: a.role, email: a.email }));
      },
      /** Tambah: akun harus sudah ada di Authentication → Users (dibuat di dashboard atau daftar sendiri). */
      async saveAdmin(a) {
        if (!String(a.name || "").trim()) throw new Error("Isi nama pengguna.");
        if (!J.ROLES[a.role]) throw new Error("Pilih peran.");
        if (!a.id && !J.validEmail(a.email)) throw new Error("Isi email akun yang valid.");
        await rpc("admin_save", { p: { id: a.id || null, email: String(a.email || "").trim(), name: String(a.name).trim().slice(0, 40), role: a.role } });
      },
      async removeAdmin(id) { await rpc("admin_remove", { uid: id }); },

      /* ----- keuangan ----- */
      async listExpenses() {
        const { data, error } = await sb.from("expenses").select("*").order("date", { ascending: false }).order("created_at", { ascending: false }).limit(2000);
        fail(error);
        return data.map((r) => ({ id: r.id, date: r.date, category: r.category, note: r.note, amount: r.amount, createdAt: ms(r.created_at) }));
      },
      async saveExpense(e) {
        const err = J.validateExpense(e);
        if (err) throw new Error(err);
        const row = { date: e.date, category: String(e.category).trim().slice(0, 40), note: String(e.note || "").trim().slice(0, 200), amount: Math.round(+e.amount) };
        const { error } = e.id ? await sb.from("expenses").update(row).eq("id", e.id) : await sb.from("expenses").insert(row);
        fail(error);
      },
      async deleteExpense(id) { const { error } = await sb.from("expenses").delete().eq("id", id); fail(error); },

      /* ----- pelanggan & CRM ----- */
      async listCustomers() {
        const data = await rpc("admin_customers");
        return (data || []).map((c) => ({ id: c.id, email: c.email, name: c.name, whatsapp: c.whatsapp, prefs: J.normPrefs(c.prefs), createdAt: ms(c.created_at) }));
      },
      async deleteCustomer(id) { await rpc("admin_delete_customer", { uid: id }); },
      async listContacts() {
        const { data, error } = await sb.from("crm_contacts").select("*");
        fail(error);
        return data.map((c) => ({ key: c.key, name: c.name, whatsapp: c.whatsapp, email: c.email, tags: c.tags, notes: c.notes || [], createdAt: ms(c.created_at) }));
      },
      async saveContact(c) {
        const err = J.validateContact(c);
        if (err) throw new Error(err);
        const key = J.contactKey(c);
        const { error } = await sb.from("crm_contacts").upsert({
          key, name: String(c.name || "").trim().slice(0, 60), whatsapp: String(c.whatsapp || "").trim().slice(0, 20),
          email: String(c.email || "").trim().slice(0, 120), tags: String(c.tags || "").trim().slice(0, 100), notes: Array.isArray(c.notes) ? c.notes.slice(-100) : []
        });
        fail(error);
        return key;
      },
      async deleteContact(key) { const { error } = await sb.from("crm_contacts").delete().eq("key", key); fail(error); },
      async listMessages() {
        const { data, error } = await sb.from("contact_messages").select("*").order("created_at", { ascending: false }).limit(500);
        fail(error);
        return data.map((m) => ({ id: m.id, name: m.name, contact: m.contact, message: m.message, status: m.status, createdAt: ms(m.created_at) }));
      },
      async updateMessage(id, patch) { const { error } = await sb.from("contact_messages").update({ status: patch.status }).eq("id", id); fail(error); },
      async deleteMessage(id) { const { error } = await sb.from("contact_messages").delete().eq("id", id); fail(error); },
      async listAllReviews() {
        const { data, error } = await sb.from("reviews").select("*").order("created_at", { ascending: false }).limit(500);
        fail(error);
        return data.map(fromReviewRow);
      },
      async updateReview(id, patch) { const { error } = await sb.from("reviews").update({ visible: !!patch.visible }).eq("id", id); fail(error); ev.emit("reviews"); },
      async deleteReview(id) { const { error } = await sb.from("reviews").delete().eq("id", id); fail(error); ev.emit("reviews"); },
      async visitStats() {
        const since = J.dayKey(new Date(Date.now() - 90 * 864e5));
        const { data, error } = await sb.from("page_visits").select("day, count").gte("day", since);
        fail(error);
        return Object.fromEntries(data.map((r) => [r.day, r.count]));
      },

      /* ----- halaman pelanggan: kontak, ulasan, lacak, pengunjung ----- */
      async sendMessage(p) {
        const err = J.validateMessage(p);
        if (err) throw new Error(err);
        const { error } = await sb.from("contact_messages").insert({ name: String(p.name).trim().slice(0, 60), contact: String(p.contact).trim().slice(0, 120), message: String(p.message).trim().slice(0, 1000) });
        fail(error);
      },
      async listReviews() {
        const { data, error } = await sb.from("reviews").select("*").eq("visible", true).order("created_at", { ascending: false }).limit(200);
        fail(error);
        return data.map(fromReviewRow);
      },
      async addReview(p) {
        if (!cust) throw new Error("Masuk dulu untuk menulis ulasan.");
        const err = J.validateReview(p);
        if (err) throw new Error(err);
        const item = menu.find((m) => m.id === p.itemId);
        const { error } = await sb.from("reviews").insert({
          customer_id: cust.id, name: (cust.name || "Member").slice(0, 60), item_id: item ? item.id : "", item_name: item ? item.name : "",
          rating: Math.round(+p.rating), text: String(p.text).trim().slice(0, 500)
        });
        fail(error);
        ev.emit("reviews");
      },
      async trackOrder(num, verify) { return (await rpc("track_order", { num: String(num || "").trim().toUpperCase(), verify: String(verify || "").trim() })) || null; },
      async trackVisit() {
        if (sessionStorage.getItem("warjo_visit")) return;
        sessionStorage.setItem("warjo_visit", "1");
        try { await rpc("track_visit"); } catch (e) { console.error(e); }
      }
    };
  }

  W.WarjoStore = cfg.supabaseUrl && cfg.supabaseAnonKey ? createSupabaseStore() : createLocalStore();
  W.WarjoStore.normItem = normItem;
})(window);
