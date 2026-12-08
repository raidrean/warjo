/* =====================================================================
   admin-erp.js: tab Keuangan (Pemilik) dan Pelanggan & CRM (Pemilik, Kasir)
   Memakai helper dari admin.js lewat window.WarjoAdmin.

   Keuangan
   - Pengeluaran dicatat manual (tanggal, kategori, keterangan, jumlah).
   - Pendapatan TIDAK diketik ulang: setiap pesanan yang ditandai Lunas
     otomatis masuk laporan laba/rugi dan buku besar (jurnal otomatis).
   Pelanggan & CRM
   - Satu daftar dari: akun member, pesanan tamu (dikenali dari nomor WA),
     dan kontak yang ditambah manual (prospek).
   - Segmentasi otomatis (VIP / Langganan / Baru / Pasif / Prospek),
     riwayat pesanan, riwayat interaksi (catatan + pesan kontak + ulasan).
   ===================================================================== */
(function () {
  "use strict";
  const A = window.WarjoAdmin;
  const { J, Store, esc, rp, $, toast, run } = A;

  const dateStr = (ms) => new Date(ms).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
  const dateTimeStr = (ms) => new Date(ms).toLocaleString("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const todayKey = () => J.dayKey(new Date());
  const keyMs = (key) => new Date(`${key}T12:00:00`).getTime();

  /* =================================================================
     KEUANGAN
     ================================================================= */
  let finRange = "d30";
  let expenses = null;
  async function loadExpenses() {
    try { expenses = await Store.listExpenses(); } catch (e) { expenses = []; toast(e.message); }
    if (A.tab() === "finance") renderFinance();
  }
  /** Akun kas untuk buku besar menurut metode bayar. */
  const cashAccount = (method) => (method === "Tunai" ? "Kas tunai" : method === "Kartu Debit" ? "Bank (debit)" : "Bank / e-wallet (QRIS)");

  /** Semua angka keuangan untuk satu periode. Pendapatan diakui saat pesanan Lunas (paidAt). */
  function financeData(r) {
    const sales = A.orders().filter((o) => o.status !== J.CANCELLED && o.paymentStatus === "paid")
      .map((o) => ({ ...o, at: o.paidAt || o.createdAt }))
      .filter((o) => A.rangeHas(o.at, r));
    const exp = (expenses || []).filter((e) => A.rangeHas(keyMs(e.date), r));
    const gross = A.sum(sales, (o) => o.subtotal);
    const disc = A.sum(sales, (o) => o.discount);
    const fees = A.sum(sales, (o) => o.fee);
    const revenue = A.sum(sales, (o) => o.total);
    const byCat = {};
    exp.forEach((e) => { byCat[e.category] = (byCat[e.category] || 0) + e.amount; });
    const cost = A.sum(exp, (e) => e.amount);
    // jurnal: penjualan (debit kas) & pengeluaran (kredit kas), urut waktu
    const journal = [
      ...sales.map((o) => ({ at: o.at, ref: o.orderNumber, desc: `Penjualan #${o.orderNumber}`, account: cashAccount(o.payment), contra: "Pendapatan penjualan", debit: o.total, credit: 0 })),
      ...exp.map((e) => ({ at: keyMs(e.date), ref: e.id, desc: `${e.category}${e.note ? `: ${e.note}` : ""}`, account: "Kas tunai", contra: `Beban ${e.category.toLowerCase()}`, debit: 0, credit: e.amount }))
    ].sort((a, b) => a.at - b.at);
    let bal = 0;
    journal.forEach((j) => { bal += j.debit - j.credit; j.balance = bal; });
    return { sales, exp, gross, disc, fees, revenue, byCat, cost, profit: revenue - cost, journal };
  }

  function renderFinance() {
    if (expenses === null) { $("#view").innerHTML = `<h2>Keuangan</h2><p class="sub">Memuat...</p>`; loadExpenses(); return; }
    const d = financeData(finRange);
    const margin = d.revenue ? Math.round((d.profit / d.revenue) * 100) : 0;
    const marginTxt = `${margin < 0 ? "−" : ""}${Math.abs(margin)}%`;
    const first = Math.min(Date.now(), ...A.orders().map((o) => o.createdAt), ...expenses.map((e) => keyMs(e.date)));
    const buckets = A.periodBuckets(finRange, first);
    const idx = Object.fromEntries(buckets.map((b, i) => [b.key, i]));
    const inc = buckets.map(() => 0), out = buckets.map(() => 0);
    d.sales.forEach((o) => { const i = idx[A.bucketKey(o.at, finRange)]; if (i != null) inc[i] += o.total; });
    if (finRange !== "today") d.exp.forEach((e) => { const i = idx[e.date]; if (i != null) out[i] += e.amount; });
    else d.exp.forEach((e) => { out[out.length - 1] += e.amount; }); // pengeluaran hari ini tanpa jam → jam terakhir
    const shown = d.journal.slice(-200).reverse();

    $("#view").innerHTML = `
      <h2>Keuangan</h2>
      <p class="sub">Pendapatan masuk <strong>otomatis</strong> dari pesanan yang ditandai Lunas (tidak perlu diketik ulang). Pengeluaran dicatat di bawah. Hasilnya jadi laporan laba/rugi dan buku besar.</p>
      <div class="toolbar">
        <div class="chips" role="group" aria-label="Periode">${Object.entries(A.RANGES).map(([k, l]) => `<button class="chip ${k === finRange ? "on" : ""}" data-fr="${k}" aria-pressed="${k === finRange}">${l}</button>`).join("")}</div>
        <button class="btn" id="ledger-csv" ${d.journal.length ? "" : "disabled"}>Unduh buku besar (CSV)</button>
        <button class="btn primary" id="exp-add">Catat pengeluaran</button>
      </div>
      <div class="stats">
        <div class="stat"><b>${rp(d.revenue)}</b><span>Pendapatan (${d.sales.length} pesanan lunas)</span></div>
        <div class="stat"><b>${rp(d.cost)}</b><span>Pengeluaran (${d.exp.length} catatan)</span></div>
        <div class="stat ${d.profit < 0 ? "warn" : ""}"><b>${d.profit < 0 ? "−" : ""}${rp(Math.abs(d.profit))}</b><span>${d.profit < 0 ? "Rugi" : "Laba"} bersih</span></div>
        <div class="stat"><b>${d.revenue ? marginTxt : "–"}</b><span>Margin laba</span></div>
      </div>
      <section class="card">
        <h3>Pendapatan vs pengeluaran ${finRange === "today" ? "hari ini (per jam)" : "per hari"}</h3>
        ${d.revenue || d.cost ? A.columnChart({ cats: buckets, series: [{ name: "Pendapatan", cls: "s1", values: inc }, { name: "Pengeluaran", cls: "s2", values: out }], title: "Pendapatan vs pengeluaran" })
          : `<p class="small">Belum ada pendapatan lunas atau pengeluaran di periode ini.</p>`}
      </section>
      <div class="report-grid">
        <section class="card">
          <h3>Laporan laba/rugi</h3>
          <table class="tbl pl"><tbody>
            <tr><td>Penjualan kotor</td><td class="num">${rp(d.gross)}</td></tr>
            <tr><td>Diskon & voucher</td><td class="num">−${rp(d.disc)}</td></tr>
            <tr><td>Biaya layanan</td><td class="num">${rp(d.fees)}</td></tr>
            <tr class="sum"><td>Pendapatan bersih</td><td class="num">${rp(d.revenue)}</td></tr>
            ${Object.entries(d.byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<tr><td>Beban ${esc(c.toLowerCase())}</td><td class="num">−${rp(v)}</td></tr>`).join("") || `<tr><td class="small">Belum ada pengeluaran</td><td></td></tr>`}
            <tr class="sum"><td>Total beban</td><td class="num">−${rp(d.cost)}</td></tr>
            <tr class="total ${d.profit < 0 ? "neg" : ""}"><td>${d.profit < 0 ? "Rugi" : "Laba"} bersih</td><td class="num">${d.profit < 0 ? "−" : ""}${rp(Math.abs(d.profit))}</td></tr>
          </tbody></table>
          <p class="small">Laporan sederhana (basis kas): pendapatan diakui saat lunas, beban saat dicatat. Belum memperhitungkan pajak & penyusutan.</p>
        </section>
        <section class="card">
          <h3>Pengeluaran</h3>
          ${d.exp.length ? `<table class="tbl"><thead><tr><th>Tanggal</th><th>Kategori</th><th class="num">Jumlah</th><th></th></tr></thead><tbody>
            ${d.exp.map((e) => `<tr><td>${esc(A.dayLabel(e.date, { day: "numeric", month: "short" }))}</td><td>${esc(e.category)}${e.note ? `<small class="muted-line">${esc(e.note)}</small>` : ""}</td><td class="num">${rp(e.amount)}</td>
              <td class="num"><button class="btn sm" data-exp-edit="${esc(e.id)}">Ubah</button> <button class="btn sm danger" data-exp-rm="${esc(e.id)}" aria-label="Hapus pengeluaran ${esc(e.category)}">×</button></td></tr>`).join("")}
          </tbody></table>` : `<p class="small">Belum ada pengeluaran di periode ini. Tekan <strong>Catat pengeluaran</strong> untuk menambah (mis. belanja bahan baku, gas, gaji).</p>`}
        </section>
      </div>
      <section class="card">
        <h3>Buku besar kas (jurnal otomatis)</h3>
        <p class="small">Setiap pesanan lunas tercatat sebagai kas masuk (debit kas, kredit pendapatan) dan setiap pengeluaran sebagai kas keluar. Pesanan yang dibatalkan atau dibatalkan lunasnya otomatis keluar dari jurnal. Saldo dihitung dari awal periode.</p>
        ${shown.length ? `<div class="tbl-scroll"><table class="tbl ledger"><thead><tr><th>Waktu</th><th>Keterangan</th><th>Akun</th><th class="num">Debit (masuk)</th><th class="num">Kredit (keluar)</th><th class="num">Saldo</th></tr></thead><tbody>
          ${shown.map((j) => `<tr><td>${esc(dateTimeStr(j.at))}</td><td>${esc(j.desc)}</td><td>${esc(j.account)} <small class="muted-line">lawan: ${esc(j.contra)}</small></td>
            <td class="num">${j.debit ? rp(j.debit) : ""}</td><td class="num">${j.credit ? rp(j.credit) : ""}</td><td class="num">${j.balance < 0 ? "−" : ""}${rp(Math.abs(j.balance))}</td></tr>`).join("")}
        </tbody></table></div>${d.journal.length > shown.length ? `<p class="small">Menampilkan 200 entri terakhir. Unduh CSV untuk semuanya.</p>` : ""}`
        : `<p class="small">Belum ada transaksi di periode ini.</p>`}
      </section>`;

    document.querySelectorAll("[data-fr]").forEach((b) => (b.onclick = () => { finRange = b.dataset.fr; renderFinance(); }));
    $("#exp-add").onclick = () => expenseForm();
    document.querySelectorAll("[data-exp-edit]").forEach((b) => (b.onclick = () => expenseForm(expenses.find((e) => e.id === b.dataset.expEdit))));
    document.querySelectorAll("[data-exp-rm]").forEach((b) => (b.onclick = () => {
      const e = expenses.find((x) => x.id === b.dataset.expRm);
      if (confirm(`Hapus pengeluaran ${e.category} ${rp(e.amount)}?`)) run(async () => { await Store.deleteExpense(e.id); await loadExpenses(); }, "Pengeluaran dihapus");
    }));
    $("#ledger-csv").onclick = () => {
      const rows = [["Waktu", "Keterangan", "Akun", "Akun lawan", "Debit", "Kredit", "Saldo"]];
      d.journal.forEach((j) => rows.push([dateTimeStr(j.at), j.desc, j.account, j.contra, j.debit, j.credit, j.balance]));
      rows.push([], ["Pendapatan bersih", "", "", "", d.revenue], ["Total beban", "", "", "", "", d.cost], ["Laba bersih", "", "", "", d.profit]);
      J.downloadText(`buku-besar-warjo-${A.RANGES[finRange].toLowerCase().replace(/\s+/g, "-")}-${todayKey()}.csv`, J.toCSV(rows));
    };
  }

  function expenseForm(e) {
    e = e || { date: todayKey(), category: J.EXPENSE_CATEGORIES[0], note: "", amount: "" };
    $("#modal").innerHTML = `<form class="dlg" id="ef" role="dialog" aria-modal="true" aria-labelledby="ef-t"><h3 id="ef-t">${e.id ? "Ubah" : "Catat"} pengeluaran</h3><div class="f">
      <label>Tanggal<input name="date" type="date" value="${esc(e.date)}" max="${todayKey()}" required /></label>
      <label>Kategori<select name="category">${[...new Set([...J.EXPENSE_CATEGORIES, e.category])].map((c) => `<option ${c === e.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label class="wide">Keterangan<input name="note" maxlength="200" value="${esc(e.note)}" placeholder="mis. beras 25 kg, gas 3 tabung" /></label>
      <label>Jumlah (Rp)<input name="amount" type="number" min="1" step="500" value="${esc(e.amount)}" required /></label>
    </div><footer><button type="button" class="btn" id="cancel">Batal</button><button class="btn primary">Simpan</button></footer></form>`;
    A.openModal();
    $("#cancel").onclick = A.closeModal;
    $("#ef").onsubmit = (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      const err = J.validateExpense(f);
      if (err) return toast(err);
      run(async () => { await Store.saveExpense({ ...f, id: e.id }); A.closeModal(); await loadExpenses(); }, "Pengeluaran tersimpan");
    };
  }

  /* =================================================================
     PELANGGAN & CRM
     ================================================================= */
  let sub = "people"; // people | messages | reviews
  let seg = "semua";
  let crmQ = "";
  let crm = null; // { members, contacts, messages, reviews }
  async function loadCrm() {
    try {
      const [members, contacts, messages, reviews] = await Promise.all([Store.listCustomers(), Store.listContacts(), Store.listMessages(), Store.listAllReviews()]);
      crm = { members, contacts, messages, reviews };
    } catch (e) {
      crm = crm || { members: [], contacts: [], messages: [], reviews: [] };
      toast(e.message);
    }
    updateMsgBadge();
    if (A.tab() === "customers") renderCustomers();
  }
  function updateMsgBadge() {
    const b = $("#badge-msgs");
    if (b) b.textContent = crm ? crm.messages.filter((m) => m.status === "baru").length || "" : "";
  }
  // cek pesan baru berkala (badge di tab Pelanggan)
  setInterval(() => {
    const me = A.me();
    if (!me || !J.can(me.role, "customers") || document.hidden) return;
    Store.listMessages().then((m) => { if (crm) { crm.messages = m; updateMsgBadge(); } }).catch(() => {});
  }, 30000);
  Store.on("messages", () => { if (crm) loadCrm(); });

  const waKey = (wa) => (J.validWhatsapp(wa) ? "wa:" + J.waNumber(wa) : "");
  /** Gabungkan member, pesanan tamu (dikenali dari WA), dan kontak manual jadi satu daftar pelanggan. */
  function buildPeople() {
    const map = new Map();
    const get = (key) => {
      if (!map.has(key)) map.set(key, { key, name: "", whatsapp: "", email: "", type: "tamu", memberId: "", prefs: null, createdAt: 0, tags: "", notes: [], contact: null, orders: [] });
      return map.get(key);
    };
    const memberKey = {};
    crm.members.forEach((m) => {
      const key = waKey(m.whatsapp) || "email:" + String(m.email).toLowerCase();
      const p = get(key);
      Object.assign(p, { type: "member", memberId: m.id, name: m.name || p.name, whatsapp: m.whatsapp, email: m.email, prefs: m.prefs, createdAt: m.createdAt });
      memberKey[m.id] = key;
    });
    A.orders().forEach((o) => {
      const key = (o.customerId && memberKey[o.customerId]) || waKey(o.whatsapp);
      if (!key) return; // tamu tanpa nomor WA (mis. makan di tempat) tidak bisa dikenali
      const p = get(key);
      if (!p.name) p.name = o.customer;
      if (!p.whatsapp) p.whatsapp = o.whatsapp;
      if (!p.createdAt || o.createdAt < p.createdAt) p.createdAt = p.type === "member" ? p.createdAt || o.createdAt : o.createdAt;
      p.orders.push(o);
    });
    crm.contacts.forEach((c) => {
      const p = get(c.key);
      p.contact = c;
      p.name = p.name || c.name;
      p.whatsapp = p.whatsapp || c.whatsapp;
      p.email = p.email || c.email;
      p.tags = c.tags || "";
      p.notes = Array.isArray(c.notes) ? c.notes : [];
      if (!p.createdAt) p.createdAt = c.createdAt;
    });
    const now = Date.now();
    return [...map.values()].map((p) => {
      const valid = p.orders.filter((o) => o.status !== J.CANCELLED);
      const stats = { orders: valid.length, spent: A.sum(valid, (o) => o.total), last: Math.max(0, ...valid.map((o) => o.createdAt)) };
      if (p.type === "tamu" && !p.orders.length) p.type = "kontak";
      p.orders.sort((a, b) => b.createdAt - a.createdAt);
      return { ...p, history: p.orders, ...stats, segment: J.segmentOf(stats, now) }; // history = daftar pesanan, orders = jumlah
    }).sort((a, b) => b.spent - a.spent || b.last - a.last || a.name.localeCompare(b.name));
  }
  const TYPE_LABEL = { member: "Member", tamu: "Tamu", kontak: "Kontak" };

  function renderCustomers() {
    if (crm === null) { $("#view").innerHTML = `<h2>Pelanggan & CRM</h2><p class="sub">Memuat...</p>`; loadCrm(); return; }
    const newMsgs = crm.messages.filter((m) => m.status === "baru").length;
    const tabs = `<div class="chips subtabs" role="group" aria-label="Bagian">
      <button class="chip ${sub === "people" ? "on" : ""}" data-sub="people" aria-pressed="${sub === "people"}">Pelanggan</button>
      <button class="chip ${sub === "messages" ? "on" : ""}" data-sub="messages" aria-pressed="${sub === "messages"}">Pesan masuk${newMsgs ? ` (${newMsgs} baru)` : ""}</button>
      <button class="chip ${sub === "reviews" ? "on" : ""}" data-sub="reviews" aria-pressed="${sub === "reviews"}">Ulasan (${crm.reviews.length})</button>
      <button class="btn sm" id="crm-reload">Muat ulang</button></div>`;
    const body = sub === "messages" ? messagesHTML() : sub === "reviews" ? reviewsHTML() : peopleHTML();
    $("#view").innerHTML = `<h2>Pelanggan & CRM</h2>
      <p class="sub">Data member, pelanggan tamu (dikenali dari nomor WhatsApp saat memesan), dan kontak yang kamu tambahkan. ${Store.mode === "supabase" ? "Statistik pesanan dari 90 hari terakhir." : ""}</p>
      ${tabs}${body}`;
    document.querySelectorAll("[data-sub]").forEach((b) => (b.onclick = () => { sub = b.dataset.sub; renderCustomers(); }));
    $("#crm-reload").onclick = () => loadCrm();
    if (sub === "people") bindPeople();
    else if (sub === "messages") bindMessages();
    else bindReviews();
  }

  /* ----- daftar pelanggan + segmentasi ----- */
  let peopleCache = [];
  function peopleHTML() {
    const all = buildPeople();
    peopleCache = all;
    const q = crmQ.trim().toLowerCase();
    const rows = all.filter((p) => (seg === "semua" || (seg === "promo" ? p.prefs && p.prefs.promo : p.segment === seg))
      && (!q || [p.name, p.whatsapp, p.email, p.tags].join(" ").toLowerCase().includes(q)));
    const segCount = (k) => all.filter((p) => p.segment === k).length;
    const promoCount = all.filter((p) => p.prefs && p.prefs.promo).length;
    const promoWa = rows.filter((p) => p.prefs && p.prefs.promo && J.validWhatsapp(p.whatsapp));
    return `
      <div class="seg-grid">
        ${Object.entries(J.SEGMENTS).map(([k, s]) => `<button class="seg-card ${seg === k ? "on" : ""}" data-seg="${k}" aria-pressed="${seg === k}">
          <b>${segCount(k)}</b><span class="seg-tag ${k}">${s.label}</span><small>${s.desc}</small></button>`).join("")}
      </div>
      <div class="toolbar">
        <input id="crm-q" type="search" placeholder="Cari nama, WA, email, label..." value="${esc(crmQ)}" aria-label="Cari pelanggan" />
        <div class="chips">
          <button class="chip ${seg === "semua" ? "on" : ""}" data-seg="semua" aria-pressed="${seg === "semua"}">Semua (${all.length})</button>
          <button class="chip ${seg === "promo" ? "on" : ""}" data-seg="promo" aria-pressed="${seg === "promo"}" title="Member yang setuju dikirimi info promo">Mau info promo (${promoCount})</button>
        </div>
        ${promoWa.length ? `<button class="btn" id="copy-wa" title="Hanya member yang mengizinkan info promo">Salin ${promoWa.length} nomor WA promo</button>` : ""}
        <button class="btn" id="crm-csv" ${rows.length ? "" : "disabled"}>Unduh CSV</button>
        <button class="btn primary" id="crm-add">Tambah pelanggan</button>
      </div>
      ${rows.length ? `<div class="tbl-scroll"><table class="tbl crm"><thead><tr><th>Nama</th><th>Kontak</th><th>Tipe</th><th class="num">Pesanan</th><th class="num">Total belanja</th><th>Terakhir pesan</th><th>Segmen</th></tr></thead><tbody>
        ${rows.map((p) => `<tr class="click" data-person="${esc(p.key)}" tabindex="0">
          <td><strong>${esc(p.name || "Tanpa nama")}</strong>${p.tags ? `<small class="muted-line">${esc(p.tags)}</small>` : ""}</td>
          <td>${esc(p.whatsapp || "")}${p.email ? `<small class="muted-line">${esc(p.email)}</small>` : ""}</td>
          <td><span class="member-tag ${p.type === "member" ? "" : "guest"}">${TYPE_LABEL[p.type]}</span></td>
          <td class="num">${p.orders}</td><td class="num">${rp(p.spent)}</td>
          <td>${p.last ? esc(dateStr(p.last)) : "–"}</td>
          <td><span class="seg-tag ${p.segment}">${J.SEGMENTS[p.segment].label}</span></td></tr>`).join("")}
      </tbody></table></div>` : `<div class="empty">Belum ada pelanggan yang cocok. Pelanggan muncul otomatis setelah memesan dengan nomor WhatsApp atau mendaftar akun.</div>`}`;
  }
  function bindPeople() {
    document.querySelectorAll("[data-seg]").forEach((b) => (b.onclick = () => { seg = seg === b.dataset.seg && b.dataset.seg !== "semua" ? "semua" : b.dataset.seg; renderCustomers(); }));
    const qi = $("#crm-q");
    qi.oninput = () => {
      crmQ = qi.value;
      const pos = qi.selectionStart;
      renderCustomers();
      const n = $("#crm-q");
      n.focus();
      n.setSelectionRange(pos, pos);
    };
    $("#crm-add").onclick = () => contactForm();
    const cp = $("#copy-wa");
    if (cp) cp.onclick = () => {
      const nums = peopleCache.filter((p) => p.prefs && p.prefs.promo && J.validWhatsapp(p.whatsapp)).map((p) => J.waNumber(p.whatsapp)).join("\n");
      navigator.clipboard.writeText(nums).then(() => toast("Nomor WA disalin. Tempel di daftar siaran WhatsApp Business."), () => toast("Gagal menyalin."));
    };
    $("#crm-csv").onclick = () => {
      const rows = [["Nama", "WhatsApp", "Email", "Tipe", "Segmen", "Pesanan", "Total belanja", "Terakhir pesan", "Mau info promo", "Label"]];
      peopleCache.forEach((p) => rows.push([p.name, p.whatsapp, p.email, TYPE_LABEL[p.type], J.SEGMENTS[p.segment].label, p.orders, p.spent, p.last ? J.dayKey(new Date(p.last)) : "", p.prefs && p.prefs.promo ? "Ya" : "", p.tags]));
      J.downloadText(`pelanggan-warjo-${todayKey()}.csv`, J.toCSV(rows));
    };
    document.querySelectorAll("[data-person]").forEach((tr) => {
      const open = () => personDetail(tr.dataset.person);
      tr.onclick = open;
      tr.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
    });
  }

  function contactForm(p) {
    const edit = !!p;
    p = p || { name: "", whatsapp: "", email: "", tags: "", notes: [] };
    const member = p.type === "member";
    $("#modal").innerHTML = `<form class="dlg" id="ctf" role="dialog" aria-modal="true" aria-labelledby="ctf-t"><h3 id="ctf-t">${edit ? "Ubah data" : "Tambah pelanggan / prospek"}</h3>
      ${member ? `<p class="small">Nama, WA, dan email member diubah oleh pelanggan sendiri dari akunnya. Di sini kamu bisa mengatur label.</p>` : ""}
      <div class="f">
        <label class="wide">Nama<input name="name" maxlength="60" value="${esc(p.name)}" ${member ? "disabled" : "required"} /></label>
        <label>WhatsApp<input name="whatsapp" type="tel" maxlength="20" value="${esc(p.whatsapp)}" ${member || (edit && p.key.startsWith("wa:")) ? "disabled" : ""} placeholder="08123456789" /></label>
        <label>Email<input name="email" type="email" maxlength="120" value="${esc(p.email)}" ${member ? "disabled" : ""} /></label>
        <label class="wide">Label (pisahkan koma)<input name="tags" maxlength="100" value="${esc(p.tags)}" placeholder="mis. kantor sebelah, suka pedas, pesan rutin" /></label>
        ${edit ? "" : `<label class="wide">Catatan awal (opsional)<textarea name="note" rows="2" maxlength="500" placeholder="mis. tanya paket nasi kotak untuk acara"></textarea></label>`}
      </div><footer><button type="button" class="btn" id="cancel">Batal</button><button class="btn primary">Simpan</button></footer></form>`;
    A.openModal();
    $("#cancel").onclick = A.closeModal;
    $("#ctf").onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const data = {
        name: member ? p.name : f.get("name") ?? p.name, whatsapp: f.get("whatsapp") ?? p.whatsapp, email: f.get("email") ?? p.email,
        tags: f.get("tags"), notes: p.notes || []
      };
      if (!edit && f.get("note")) data.notes = [{ at: Date.now(), by: A.me().name, text: String(f.get("note")).trim().slice(0, 500) }];
      const err = J.validateContact(data);
      if (err) return toast(err);
      run(async () => { await Store.saveContact(data); A.closeModal(); await loadCrm(); }, "Pelanggan tersimpan");
    };
  }

  function personDetail(key) {
    const p = buildPeople().find((x) => x.key === key);
    if (!p) return;
    const contactStr = [p.whatsapp, p.email].filter(Boolean).map((s) => s.toLowerCase());
    const msgs = crm.messages.filter((m) => contactStr.includes(String(m.contact).toLowerCase()) || (J.validWhatsapp(m.contact) && p.whatsapp && J.waNumber(m.contact) === J.waNumber(p.whatsapp)));
    const revs = p.memberId ? crm.reviews.filter((r) => r.customerId === p.memberId) : [];
    // riwayat interaksi: catatan admin + pesan kontak + ulasan, terbaru di atas
    const timeline = [
      ...p.notes.map((n) => ({ at: n.at, kind: "Catatan", by: n.by, text: n.text })),
      ...msgs.map((m) => ({ at: m.createdAt, kind: "Pesan kontak", by: m.name, text: m.message })),
      ...revs.map((r) => ({ at: r.createdAt, kind: `Ulasan ${"★".repeat(r.rating)}`, by: r.itemName || "Umum", text: r.text }))
    ].sort((a, b) => b.at - a.at);
    const wa = J.validWhatsapp(p.whatsapp) ? `<a class="btn sm wa" href="https://wa.me/${J.waNumber(p.whatsapp)}?text=${encodeURIComponent(`Halo ${p.name || "Kak"}, ini dari Warjo.`)}" target="_blank" rel="noopener">WhatsApp</a>` : "";
    const canDelMember = p.type === "member" && A.can("customers.delete");
    $("#modal").innerHTML = `<div class="dlg wide-dlg" role="dialog" aria-modal="true" aria-labelledby="pd-t">
      <div class="pd-head"><div><h3 id="pd-t">${esc(p.name || "Tanpa nama")}</h3>
        <p class="small"><span class="member-tag ${p.type === "member" ? "" : "guest"}">${TYPE_LABEL[p.type]}</span> <span class="seg-tag ${p.segment}">${J.SEGMENTS[p.segment].label}</span>
        ${p.tags ? ` · ${esc(p.tags)}` : ""}</p></div>${wa}</div>
      <div class="stats mini">
        <div class="stat"><b>${p.orders}</b><span>Pesanan</span></div>
        <div class="stat"><b>${rp(p.spent)}</b><span>Total belanja</span></div>
        <div class="stat"><b>${p.orders ? rp(p.spent / p.orders) : "–"}</b><span>Rata-rata</span></div>
        <div class="stat"><b>${p.last ? esc(dateStr(p.last)) : "–"}</b><span>Terakhir pesan</span></div>
      </div>
      <p class="small">${[p.whatsapp && `WA ${esc(p.whatsapp)}`, p.email && esc(p.email), p.createdAt && `${p.type === "member" ? "Member sejak" : "Pertama tercatat"} ${esc(dateStr(p.createdAt))}`,
        p.prefs && `Notif status WA: ${p.prefs.waStatus ? "ya" : "tidak"} · Info promo: ${p.prefs.promo ? "ya" : "tidak"}`].filter(Boolean).join(" · ")}</p>
      <h4>Riwayat interaksi</h4>
      <form id="note-f" class="note-f"><label class="sr-only" for="note-t">Catatan baru</label><textarea id="note-t" name="text" rows="2" maxlength="500" placeholder="Tambah catatan: mis. komplain nasi kurang hangat, sudah diganti"></textarea><button class="btn primary sm">Simpan catatan</button></form>
      ${timeline.length ? `<ul class="timeline">${timeline.map((t) => `<li><small>${esc(dateTimeStr(t.at))} · <strong>${esc(t.kind)}</strong>${t.by ? ` · ${esc(t.by)}` : ""}</small><p>${esc(t.text)}</p></li>`).join("")}</ul>` : `<p class="small">Belum ada interaksi tercatat.</p>`}
      <h4>Riwayat pesanan</h4>
      ${p.history.length ? `<div class="tbl-scroll"><table class="tbl"><thead><tr><th>No.</th><th>Tanggal</th><th>Item</th><th class="num">Total</th><th>Status</th></tr></thead><tbody>
        ${p.history.slice(0, 30).map((o) => `<tr><td>#${esc(o.orderNumber)}</td><td>${esc(dateTimeStr(o.createdAt))}</td><td>${esc(o.items.map((i) => `${i.qty}× ${i.name}`).join(", "))}</td><td class="num">${rp(o.total)}</td><td>${esc(J.statusLabel(o))} · ${esc(J.PAYMENT_LABELS[o.paymentStatus] || "")}</td></tr>`).join("")}
      </tbody></table></div>` : `<p class="small">Belum pernah memesan.</p>`}
      <footer>
        ${canDelMember ? `<button type="button" class="btn danger" id="pd-del-member">Hapus akun member</button>` : ""}
        ${p.contact ? `<button type="button" class="btn danger" id="pd-del">Hapus catatan CRM</button>` : ""}
        <span class="grow"></span>
        <button type="button" class="btn" id="pd-edit">Ubah data</button>
        <button type="button" class="btn primary" id="cancel">Tutup</button>
      </footer></div>`;
    A.openModal();
    $("#cancel").onclick = A.closeModal;
    $("#pd-edit").onclick = () => contactForm(p);
    $("#note-f").onsubmit = (e) => {
      e.preventDefault();
      const text = $("#note-t").value.trim();
      if (text.length < 2) return toast("Tulis catatannya dulu.");
      if (!J.validWhatsapp(p.whatsapp) && !J.validEmail(p.email)) return toast("Pelanggan ini tidak punya WA/email, catatan tidak bisa disimpan.");
      run(async () => {
        await Store.saveContact({ name: p.name, whatsapp: p.whatsapp, email: p.email, tags: p.tags, notes: [...p.notes, { at: Date.now(), by: A.me().name, text: text.slice(0, 500) }] });
        await loadCrm();
        personDetail(key);
      }, "Catatan disimpan");
    };
    const del = $("#pd-del");
    if (del) del.onclick = () => {
      if (!confirm("Hapus label & catatan CRM pelanggan ini? Riwayat pesanan tetap ada.")) return;
      run(async () => { await Store.deleteContact(p.contact.key); A.closeModal(); await loadCrm(); }, "Catatan CRM dihapus");
    };
    const delM = $("#pd-del-member");
    if (delM) delM.onclick = () => {
      if (!confirm(`Hapus akun member ${p.name} (${p.email})? Pelanggan tidak bisa masuk lagi dengan akun ini. Riwayat pesanannya tetap ada sebagai pesanan tamu. Tidak bisa dibatalkan.`)) return;
      run(async () => { await Store.deleteCustomer(p.memberId); A.closeModal(); await loadCrm(); }, "Akun member dihapus");
    };
  }

  /* ----- pesan masuk (form Kontak Kami) ----- */
  const MSG_STATUS = { baru: "Baru", dibalas: "Dibalas", selesai: "Selesai" };
  function replyLink(m) {
    if (J.validWhatsapp(m.contact)) return `<a class="btn sm wa" href="https://wa.me/${J.waNumber(m.contact)}?text=${encodeURIComponent(`Halo ${m.name}, terima kasih sudah menghubungi Warjo. `)}" target="_blank" rel="noopener" data-replied="${esc(m.id)}">Balas via WA</a>`;
    if (J.validEmail(m.contact)) return `<a class="btn sm" href="mailto:${encodeURIComponent(m.contact)}?subject=${encodeURIComponent("Balasan dari Warjo")}" data-replied="${esc(m.id)}">Balas via email</a>`;
    return "";
  }
  function messagesHTML() {
    if (!crm.messages.length) return `<div class="empty">Belum ada pesan dari halaman Kontak Kami.</div>`;
    return `<div class="msg-list">${crm.messages.map((m) => `<article class="msg ${m.status === "baru" ? "new" : ""}">
      <header><strong>${esc(m.name)}</strong> <span class="small">${esc(m.contact)} · ${esc(dateTimeStr(m.createdAt))}</span><span class="st">${MSG_STATUS[m.status] || esc(m.status)}</span></header>
      <p>${esc(m.message)}</p>
      <footer class="acts">${replyLink(m)}
        ${m.status !== "dibalas" ? `<button class="btn sm" data-msg="${esc(m.id)}" data-to="dibalas">Tandai dibalas</button>` : ""}
        ${m.status !== "selesai" ? `<button class="btn sm ok" data-msg="${esc(m.id)}" data-to="selesai">Selesai</button>` : ""}
        <button class="btn sm" data-msg-crm="${esc(m.id)}">Simpan ke CRM</button>
        <button class="btn sm danger" data-msg-rm="${esc(m.id)}">Hapus</button></footer></article>`).join("")}</div>`;
  }
  function bindMessages() {
    const setStatus = (id, status) => run(async () => { await Store.updateMessage(id, { status }); await loadCrm(); });
    document.querySelectorAll("[data-msg]").forEach((b) => (b.onclick = () => setStatus(b.dataset.msg, b.dataset.to)));
    document.querySelectorAll("[data-replied]").forEach((a) => a.addEventListener("click", () => {
      const m = crm.messages.find((x) => x.id === a.dataset.replied);
      if (m && m.status === "baru") setStatus(m.id, "dibalas");
    }));
    document.querySelectorAll("[data-msg-rm]").forEach((b) => (b.onclick = () => {
      if (confirm("Hapus pesan ini?")) run(async () => { await Store.deleteMessage(b.dataset.msgRm); await loadCrm(); }, "Pesan dihapus");
    }));
    document.querySelectorAll("[data-msg-crm]").forEach((b) => (b.onclick = () => {
      const m = crm.messages.find((x) => x.id === b.dataset.msgCrm);
      const wa = J.validWhatsapp(m.contact) ? m.contact : "", email = J.validEmail(m.contact) ? m.contact : "";
      const key = J.contactKey({ whatsapp: wa, email });
      const existing = crm.contacts.find((c) => c.key === key);
      const note = { at: m.createdAt, by: "Form Kontak", text: m.message };
      run(async () => {
        await Store.saveContact({ name: (existing && existing.name) || m.name, whatsapp: wa || (existing && existing.whatsapp) || "", email: email || (existing && existing.email) || "", tags: (existing && existing.tags) || "", notes: [...((existing && existing.notes) || []), note] });
        await loadCrm();
      }, "Disimpan ke CRM");
    }));
  }

  /* ----- moderasi ulasan / testimoni ----- */
  const stars = (n) => `<span class="stars" aria-label="${n} dari 5 bintang">${"★".repeat(n)}<span class="off">${"★".repeat(5 - n)}</span></span>`;
  function reviewsHTML() {
    if (!crm.reviews.length) return `<div class="empty">Belum ada ulasan. Member bisa menulis ulasan di halaman Testimoni katalog.</div>`;
    const vis = crm.reviews.filter((r) => r.visible);
    const avg = vis.length ? vis.reduce((s, r) => s + r.rating, 0) / vis.length : 0;
    return `<p class="small">Rata-rata ${avg.toLocaleString("id-ID", { maximumFractionDigits: 1 })} dari 5 (${vis.length} tampil, ${crm.reviews.length - vis.length} disembunyikan). Ulasan yang disembunyikan tidak tampil di katalog.</p>
      <div class="msg-list">${crm.reviews.map((r) => `<article class="msg ${r.visible ? "" : "hidden-rev"}">
        <header>${stars(r.rating)} <strong>${esc(r.name)}</strong> <span class="small">${r.itemName ? `${esc(r.itemName)} · ` : ""}${esc(dateTimeStr(r.createdAt))}</span>${r.visible ? "" : '<span class="st">Disembunyikan</span>'}</header>
        <p>${esc(r.text)}</p>
        <footer class="acts"><button class="btn sm" data-rev="${esc(r.id)}" data-vis="${r.visible ? "0" : "1"}">${r.visible ? "Sembunyikan" : "Tampilkan"}</button>
          <button class="btn sm danger" data-rev-rm="${esc(r.id)}">Hapus</button></footer></article>`).join("")}</div>`;
  }
  function bindReviews() {
    document.querySelectorAll("[data-rev]").forEach((b) => (b.onclick = () =>
      run(async () => { await Store.updateReview(b.dataset.rev, { visible: b.dataset.vis === "1" }); await loadCrm(); }, b.dataset.vis === "1" ? "Ulasan ditampilkan" : "Ulasan disembunyikan")));
    document.querySelectorAll("[data-rev-rm]").forEach((b) => (b.onclick = () => {
      if (confirm("Hapus ulasan ini permanen?")) run(async () => { await Store.deleteReview(b.dataset.revRm); await loadCrm(); }, "Ulasan dihapus");
    }));
  }

  A.register("finance", renderFinance);
  A.register("customers", renderCustomers);
  // badge pesan baru saat pertama masuk
  const firstLoad = setInterval(() => {
    const me = A.me();
    if (!me) return;
    clearInterval(firstLoad);
    if (J.can(me.role, "customers")) loadCrm();
  }, 500);
})();
