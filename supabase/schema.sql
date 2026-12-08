-- =====================================================================
-- PesanWarjo: skema database Supabase
-- Jalankan SEKALI di Supabase Dashboard → SQL Editor → New query → Run.
-- Aman dijalankan ulang (pakai IF NOT EXISTS / CREATE OR REPLACE).
--
-- Prinsip keamanan:
--   * Pelanggan (anon) hanya bisa: baca menu aktif & pengaturan,
--     membuat pesanan lewat fungsi place_order, dan membaca pesanannya
--     sendiri lewat get_order (butuh token rahasia dari saat memesan).
--   * Harga, diskon, voucher, stok dihitung ULANG di server, jadi tidak
--     bisa dimanipulasi dari browser.
--   * Admin = user Supabase Auth yang terdaftar di tabel public.admins,
--     dengan peran (RBAC): owner (Pemilik) · kasir · dapur. Hak akses tiap
--     peran dicek di database (policy + trigger), bukan hanya di tampilan.
--   * Member = pelanggan yang mendaftar (Supabase Auth + public.customers).
--     Hanya bisa membaca/mengubah profilnya sendiri, melihat riwayatnya
--     lewat my_orders(), dan mengklaim pesanan tamu lewat claim_orders()
--     (butuh token pesanan). Tamu tetap bisa memesan tanpa akun.
-- =====================================================================

-- ---------- tabel ----------
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.settings (id, data) values (1, jsonb_build_object(
  'serviceFee', 2000,
  'tableCount', 14,
  'open24h', true,
  'openTime', '10:00',
  'closeTime', '22:00',
  'estimateBase', 10,
  'estimatePerOrder', 2,
  'minPickupMinutes', 15,
  'timezone', 'Asia/Jakarta',
  'vouchers', jsonb_build_object('WARJO5', jsonb_build_object('flat', 5000, 'label', 'Potongan Rp5.000', 'active', true)),
  'qrisImage', ''
)) on conflict (id) do nothing;

create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.menu_items (
  id text primary key,
  name text not null,
  category text not null default 'Lainnya',
  price int not null check (price >= 0),
  image text not null default '',
  badge text not null default '',
  description text not null default '',
  tags text[] not null default '{}',
  stock int not null default 0 check (stock >= 0),
  active boolean not null default true,
  discount_percent int not null default 0 check (discount_percent between 0 and 100),
  discount_until date,
  extras jsonb not null default '[]'::jsonb,
  sort int not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  order_number text primary key,
  access_token text not null default replace(gen_random_uuid()::text, '-', ''),
  mode text not null check (mode in ('dinein', 'takeaway')),
  table_number text not null default '',
  customer text not null default '',
  whatsapp text not null default '',
  pickup_time text not null default '',
  payment text not null,
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'claimed', 'paid')),
  note text not null default '',
  items jsonb not null,
  subtotal int not null default 0,
  discount int not null default 0,
  voucher text not null default '',
  fee int not null default 0,
  total int not null default 0,
  estimate_minutes int not null default 10,
  status int not null default 0 check (status between -1 and 4),
  created_at timestamptz not null default now()
);
create index if not exists orders_created_at_idx on public.orders (created_at desc);

-- Akun pelanggan (member). Pelanggan tanpa akun tetap bisa memesan sebagai tamu.
-- Profil dibuat otomatis oleh trigger saat pelanggan mendaftar (lihat handle_new_user).
create table if not exists public.customers (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '' check (char_length(name) <= 60),
  whatsapp text not null default '' check (char_length(whatsapp) <= 20),
  favorites text[] not null default '{}' check (cardinality(favorites) <= 200),
  created_at timestamptz not null default now()
);

-- pesanan member ditandai dengan customer_id (null = tamu)
alter table public.orders add column if not exists customer_id uuid references auth.users (id) on delete set null;
create index if not exists orders_customer_idx on public.orders (customer_id, created_at desc);

create table if not exists public.order_counters (
  day date primary key,
  last int not null default 0
);

-- peran admin (RBAC). Admin lama otomatis jadi 'owner'.
alter table public.admins add column if not exists role text not null default 'owner';
alter table public.admins add column if not exists name text not null default '';
do $$ begin
  alter table public.admins add constraint admins_role_check check (role in ('owner', 'kasir', 'dapur'));
exception when duplicate_object then null; end $$;

-- kapan pesanan ditandai lunas (untuk buku besar)
alter table public.orders add column if not exists paid_at timestamptz;
-- preferensi notifikasi member: { waStatus, promo }
alter table public.customers add column if not exists prefs jsonb not null default '{}'::jsonb;

-- Pengeluaran (laporan laba/rugi & buku besar). Hanya Pemilik.
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  category text not null check (char_length(category) between 1 and 40),
  note text not null default '' check (char_length(note) <= 200),
  amount int not null check (amount > 0),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists expenses_date_idx on public.expenses (date desc);

-- CRM: catatan & label pelanggan (kunci = 'wa:628…' atau 'email:…'). Pemilik & kasir.
create table if not exists public.crm_contacts (
  key text primary key check (char_length(key) <= 140),
  name text not null default '' check (char_length(name) <= 60),
  whatsapp text not null default '' check (char_length(whatsapp) <= 20),
  email text not null default '' check (char_length(email) <= 120),
  tags text not null default '' check (char_length(tags) <= 100),
  notes jsonb not null default '[]'::jsonb check (jsonb_typeof(notes) = 'array'),
  created_at timestamptz not null default now()
);

-- Pesan dari form Kontak Kami. Siapa pun boleh mengirim, hanya Pemilik & kasir yang membaca.
create table if not exists public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  contact text not null check (char_length(contact) between 3 and 120),
  message text not null check (char_length(message) between 5 and 1000),
  status text not null default 'baru' check (status in ('baru', 'dibalas', 'selesai')),
  created_at timestamptz not null default now()
);

-- Testimoni / ulasan. Ditulis member, tampil untuk semua, bisa disembunyikan admin.
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references auth.users (id) on delete cascade,
  name text not null default '' check (char_length(name) <= 60),
  item_id text not null default '',
  item_name text not null default '' check (char_length(item_name) <= 60),
  rating int not null check (rating between 1 and 5),
  text text not null check (char_length(text) between 5 and 500),
  visible boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists reviews_created_idx on public.reviews (created_at desc);

-- Jumlah pengunjung katalog per hari (satu kali per sesi browser).
create table if not exists public.page_visits (
  day date primary key,
  count int not null default 0
);

-- ---------- helper ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- Peran admin yang sedang login (null kalau bukan admin). Sama dengan PERMS di js/shared.js.
create or replace function public.admin_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.admins where user_id = auth.uid();
$$;
create or replace function public.has_role(roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = any (roles) from public.admins where user_id = auth.uid()), false);
$$;

-- Sama dengan isOpenMinute() di js/shared.js. Mendukung jam tutup lewat tengah malam.
create or replace function public.warjo_is_open(s jsonb, minute_of_day int) returns boolean
language plpgsql immutable as $$
declare o int; c int;
begin
  if coalesce((s->>'open24h')::boolean, true) then return true; end if;
  o := split_part(s->>'openTime', ':', 1)::int * 60 + split_part(s->>'openTime', ':', 2)::int;
  c := split_part(s->>'closeTime', ':', 1)::int * 60 + split_part(s->>'closeTime', ':', 2)::int;
  if o = c then return true; end if;
  if o < c then return minute_of_day >= o and minute_of_day < c; end if;
  return minute_of_day >= o or minute_of_day < c;
end $$;

create or replace function public.order_json(o public.orders) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'orderNumber', o.order_number, 'accessToken', o.access_token, 'mode', o.mode, 'tableNumber', o.table_number,
    'customer', o.customer, 'whatsapp', o.whatsapp, 'pickupTime', o.pickup_time, 'payment', o.payment,
    'paymentStatus', o.payment_status, 'note', o.note, 'items', o.items, 'subtotal', o.subtotal,
    'discount', o.discount, 'voucher', o.voucher, 'fee', o.fee, 'total', o.total,
    'estimateMinutes', o.estimate_minutes, 'status', o.status, 'member', o.customer_id is not null,
    'createdAt', floor(extract(epoch from o.created_at) * 1000)::bigint
  );
$$;

-- ---------- membuat pesanan (dipanggil pelanggan) ----------
-- Rumus harga sama dengan priceLines() di js/shared.js.
create or replace function public.place_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s jsonb;
  tz text;
  local_now timestamp;
  today date;
  now_min int;
  pick_min int;
  min_pick int;
  table_count int;
  v_mode text := p->>'mode';
  v_payment text := p->>'payment';
  v_customer text := left(trim(coalesce(p->>'customer', '')), 60);
  v_wa text := regexp_replace(coalesce(p->>'whatsapp', ''), '[\s-]', '', 'g');
  v_pickup text := coalesce(p->>'pickupTime', '');
  v_table text := trim(coalesce(p->>'tableNumber', ''));
  line jsonb;
  m public.menu_items%rowtype;
  lbl text;
  ex jsonb;
  qty int;
  extra_sum int;
  unit int;
  cut int;
  v_subtotal int := 0;
  promo int := 0;
  voucher_code text := upper(trim(coalesce(p->>'voucher', '')));
  v jsonb;
  voucher_cut int := 0;
  v_fee int;
  v_total int;
  v_items jsonb := '[]'::jsonb;
  seq int;
  active_count int;
  r public.orders%rowtype;
begin
  select data into s from public.settings where id = 1;
  s := coalesce(s, '{}'::jsonb);
  tz := coalesce(s->>'timezone', 'Asia/Jakarta');
  local_now := now() at time zone tz;
  today := local_now::date;
  now_min := extract(hour from local_now)::int * 60 + extract(minute from local_now)::int;
  min_pick := coalesce((s->>'minPickupMinutes')::int, 15);
  table_count := coalesce((s->>'tableCount')::int, 14);

  if not public.warjo_is_open(s, now_min) then
    raise exception 'Maaf, Warjo sedang tutup.';
  end if;
  if v_payment is null or v_payment not in ('QRIS', 'Tunai', 'Dompet Digital', 'Kartu Debit') then
    raise exception 'Pilih metode pembayaran.';
  end if;

  if v_mode = 'dinein' then
    if v_table !~ '^\d{1,3}$' or v_table::int < 1 or v_table::int > table_count then
      raise exception 'Pilih nomor meja dulu.';
    end if;
    v_table := (v_table::int)::text;
    v_pickup := '';
  elsif v_mode = 'takeaway' then
    if v_customer = '' then raise exception 'Isi nama untuk pesanan bawa pulang.'; end if;
    if v_wa !~ '^(\+62|62|0)8[0-9]{7,12}$' then raise exception 'Nomor WhatsApp belum valid (contoh: 08123456789).'; end if;
    if v_pickup !~ '^\d{2}:\d{2}$' then raise exception 'Pilih jam pengambilan.'; end if;
    pick_min := split_part(v_pickup, ':', 1)::int * 60 + split_part(v_pickup, ':', 2)::int;
    if pick_min < now_min + min_pick then
      raise exception 'Jam ambil minimal % menit dari sekarang.', min_pick;
    end if;
    if not public.warjo_is_open(s, pick_min) then raise exception 'Jam ambil di luar jam buka.'; end if;
    v_table := '';
  else
    raise exception 'Pilih mode pemesanan dulu.';
  end if;

  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'Keranjang masih kosong.';
  end if;
  if jsonb_array_length(p->'items') > 50 then raise exception 'Pesanan terlalu banyak baris.'; end if;

  for line in select * from jsonb_array_elements(p->'items') loop
    qty := (line->>'qty')::int;
    if qty is null or qty < 1 or qty > 99 then raise exception 'Jumlah pesanan tidak valid.'; end if;

    select * into m from public.menu_items where id = line->>'id' and active for update;
    if not found then raise exception 'Ada menu di keranjang yang sudah tidak tersedia.'; end if;
    if m.stock < qty then raise exception 'Stok % tinggal %.', m.name, m.stock; end if;

    extra_sum := 0;
    for lbl in select jsonb_array_elements_text(coalesce(line->'extras', '[]'::jsonb)) loop
      ex := null;
      select e.val into ex from jsonb_array_elements(m.extras) as e(val) where e.val->>'label' = lbl limit 1;
      if ex is null then raise exception 'Extra "%" untuk % sudah tidak tersedia.', lbl, m.name; end if;
      extra_sum := extra_sum + coalesce((ex->>'price')::int, 0);
    end loop;

    unit := m.price + extra_sum;
    cut := case when m.discount_percent > 0 and (m.discount_until is null or m.discount_until >= today)
                then round(m.price * m.discount_percent / 100.0)::int else 0 end;
    v_subtotal := v_subtotal + unit * qty;
    promo := promo + cut * qty;

    -- stok langsung dikurangi; baris berikutnya untuk menu yang sama membaca stok terbaru
    update public.menu_items set stock = stock - qty, updated_at = now() where id = m.id;

    v_items := v_items || jsonb_build_object(
      'id', m.id, 'name', m.name, 'qty', qty,
      -- level pedas hanya untuk kategori bertanda spicy (admin → Kategori). Sama dengan isSpicyCategory() di shared.js
      'spicy', case when coalesce(
          (select (c.val->>'spicy')::boolean from jsonb_array_elements(coalesce(s->'categories', '[]'::jsonb)) as c(val) where c.val->>'name' = m.category limit 1),
          m.category in ('Makanan', 'Mie', 'Snack'))
        then coalesce(line->>'spicy', 'Tidak Pedas') else 'Tidak Pedas' end,
      'note', left(coalesce(line->>'note', ''), 200),
      'extras', coalesce(line->'extras', '[]'::jsonb),
      'price', unit, 'disc', cut
    );
  end loop;

  v := s->'vouchers'->voucher_code;
  if voucher_code <> '' and v is not null and coalesce((v->>'active')::boolean, true) and coalesce((v->>'flat')::int, 0) > 0 then
    voucher_cut := greatest(0, least((v->>'flat')::int, v_subtotal - promo));
  else
    voucher_code := '';
  end if;
  v_fee := coalesce((s->>'serviceFee')::int, 2000);
  v_total := greatest(0, v_subtotal - promo - voucher_cut) + v_fee;

  insert into public.order_counters (day, last) values (today, 1)
  on conflict (day) do update set last = public.order_counters.last + 1
  returning last into seq;

  select count(*) into active_count from public.orders where status between 0 and 3;

  insert into public.orders (
    order_number, mode, table_number, customer, whatsapp, pickup_time, payment, payment_status, note,
    items, subtotal, discount, voucher, fee, total, estimate_minutes, status, customer_id
  ) values (
    'WJ-' || to_char(today, 'MMDD') || '-' || lpad(seq::text, 3, '0'),
    v_mode, v_table, v_customer, left(coalesce(p->>'whatsapp', ''), 20), v_pickup, v_payment,
    case when v_payment in ('QRIS', 'Dompet Digital') and coalesce((p->>'paymentClaimed')::boolean, false) then 'claimed' else 'unpaid' end,
    left(trim(coalesce(p->>'note', '')), 300),
    v_items, v_subtotal, promo + voucher_cut, voucher_code, v_fee, v_total,
    coalesce((s->>'estimateBase')::int, 10) + coalesce((s->>'estimatePerOrder')::int, 2) * active_count,
    0,
    auth.uid()  -- null kalau pemesan tamu (tidak login)
  ) returning * into r;

  return public.order_json(r);
end $$;

-- ---------- pelanggan membaca pesanannya sendiri ----------
create or replace function public.get_order(num text, tok text) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.order_json(o) from public.orders o where o.order_number = num and o.access_token = tok;
$$;

-- ---------- akun pelanggan ----------
-- Profil otomatis saat ada user baru di Supabase Auth (nama & WA dari data pendaftaran).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.customers (id, name, whatsapp)
  values (new.id,
          left(coalesce(new.raw_user_meta_data->>'name', ''), 60),
          left(coalesce(new.raw_user_meta_data->>'whatsapp', ''), 20))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Riwayat pesanan member yang sedang login (50 terakhir).
create or replace function public.my_orders() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.j order by x.t desc), '[]'::jsonb)
  from (
    select public.order_json(o) as j, o.created_at as t
    from public.orders o
    where auth.uid() is not null and o.customer_id = auth.uid()
    order by o.created_at desc
    limit 50
  ) x;
$$;

-- Setelah daftar/masuk: sambungkan pesanan yang dibuat sebagai tamu di perangkat itu.
-- Butuh nomor + token rahasia pesanan, jadi tidak bisa mengklaim pesanan orang lain.
create or replace function public.claim_orders(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'Silakan masuk dulu.'; end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 50 then return 0; end if;
  update public.orders o set customer_id = auth.uid()
  from jsonb_array_elements(p) as e(val)
  where o.order_number = e.val->>'num' and o.access_token = e.val->>'tok' and o.customer_id is null;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- admin membatalkan pesanan (stok dikembalikan) ----------
create or replace function public.cancel_order(num text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders%rowtype; it jsonb;
begin
  if not public.has_role(array['owner', 'kasir']) then raise exception 'Hanya Pemilik atau Kasir yang boleh membatalkan pesanan.'; end if;
  select * into o from public.orders where order_number = num for update;
  if not found then raise exception 'Pesanan tidak ditemukan.'; end if;
  if o.status not between 0 and 3 then raise exception 'Hanya pesanan yang belum selesai yang bisa dibatalkan.'; end if;
  for it in select * from jsonb_array_elements(o.items) loop
    update public.menu_items set stock = stock + (it->>'qty')::int, updated_at = now() where id = it->>'id';
  end loop;
  update public.orders set status = -1 where order_number = num;
end $$;

-- ---------- penjaga peran (RBAC) di level baris ----------
-- Pesanan: Dapur tidak boleh mengubah status bayar. paid_at diisi otomatis saat lunas.
create or replace function public.orders_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.payment_status is distinct from old.payment_status then
    if public.is_admin() and not public.has_role(array['owner', 'kasir']) then
      raise exception 'Peran Dapur tidak boleh mengubah status pembayaran.';
    end if;
    new.paid_at := case when new.payment_status = 'paid' then now() else null end;
  end if;
  return new;
end $$;
drop trigger if exists orders_guard on public.orders;
create trigger orders_guard before update on public.orders for each row execute function public.orders_guard();

-- Menu: Kasir & Dapur hanya boleh mengubah stok dan tampil/sembunyi.
-- (place_order / cancel_order yang dipanggil pelanggan juga hanya mengubah stok.)
create or replace function public.menu_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() or public.has_role(array['owner']) then return new; end if;
  if (to_jsonb(new) - array['stock', 'active', 'updated_at']) is distinct from (to_jsonb(old) - array['stock', 'active', 'updated_at']) then
    raise exception 'Peran ini hanya boleh mengubah stok dan tampil/sembunyi menu.';
  end if;
  return new;
end $$;
drop trigger if exists menu_guard on public.menu_items;
create trigger menu_guard before update on public.menu_items for each row execute function public.menu_guard();

-- Ulasan: nama & nama menu diambil dari database, bukan dari browser.
create or replace function public.review_fill() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.name := coalesce((select left(nullif(name, ''), 60) from public.customers where id = new.customer_id), 'Member Warjo');
  new.item_name := coalesce((select left(name, 60) from public.menu_items where id = new.item_id), '');
  if new.item_name = '' then new.item_id := ''; end if;
  return new;
end $$;
drop trigger if exists review_fill on public.reviews;
create trigger review_fill before insert on public.reviews for each row execute function public.review_fill();

-- ---------- kelola pengguna admin (hanya Pemilik) ----------
create or replace function public.admin_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_role(array['owner']) then raise exception 'Hanya Pemilik yang boleh melihat daftar pengguna.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', a.user_id, 'name', a.name, 'role', a.role, 'email', u.email) order by a.created_at)
    from public.admins a join auth.users u on u.id = a.user_id
  ), '[]'::jsonb);
end $$;

-- p: { id?, email?, name, role }. Tambah = akun harus sudah ada di Authentication → Users.
create or replace function public.admin_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid;
  v_role text := p->>'role';
  v_name text := left(trim(coalesce(p->>'name', '')), 40);
begin
  if not public.has_role(array['owner']) then raise exception 'Hanya Pemilik yang boleh mengelola pengguna.'; end if;
  if v_role is null or v_role not in ('owner', 'kasir', 'dapur') then raise exception 'Peran tidak dikenal.'; end if;
  if v_name = '' then raise exception 'Isi nama pengguna.'; end if;
  if nullif(p->>'id', '') is not null then
    uid := (p->>'id')::uuid;
    if uid = auth.uid() and v_role <> 'owner' then raise exception 'Tidak bisa menurunkan peran akun sendiri.'; end if;
    update public.admins set name = v_name, role = v_role where user_id = uid;
    if not found then raise exception 'Pengguna tidak ditemukan.'; end if;
  else
    select id into uid from auth.users where lower(email) = lower(trim(coalesce(p->>'email', '')));
    if uid is null then
      raise exception 'Email itu belum punya akun. Buat dulu di Supabase → Authentication → Users → Add user.';
    end if;
    insert into public.admins (user_id, name, role) values (uid, v_name, v_role)
    on conflict (user_id) do update set name = excluded.name, role = excluded.role;
  end if;
end $$;

create or replace function public.admin_remove(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role(array['owner']) then raise exception 'Hanya Pemilik yang boleh mengelola pengguna.'; end if;
  if uid = auth.uid() then raise exception 'Tidak bisa menghapus akun sendiri.'; end if;
  delete from public.admins where user_id = uid;
end $$;

-- ---------- data pelanggan untuk admin (Pemilik & Kasir) ----------
create or replace function public.admin_customers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_role(array['owner', 'kasir']) then raise exception 'Tidak punya akses ke data pelanggan.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'email', u.email, 'name', c.name, 'whatsapp', c.whatsapp,
                                        'prefs', c.prefs, 'created_at', c.created_at) order by c.created_at desc)
    from public.customers c join auth.users u on u.id = c.id
  ), '[]'::jsonb);
end $$;

-- Hapus akun member (riwayat pesanan tetap ada, jadi pesanan tamu).
create or replace function public.admin_delete_customer(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role(array['owner']) then raise exception 'Hanya Pemilik yang boleh menghapus akun pelanggan.'; end if;
  if exists (select 1 from public.admins where user_id = uid) then
    raise exception 'Akun ini juga admin. Hapus dulu dari daftar Pengguna.';
  end if;
  delete from auth.users where id = uid;
end $$;

-- ---------- lacak pesanan tanpa token (form Lacak Pesanan) ----------
-- Cocok kalau nomor WA sama, atau nomor meja sama untuk makan di tempat. Sama dengan trackMatches() di shared.js.
-- Token & nomor WA tidak ikut dikembalikan, jadi tidak bisa dipakai untuk mengklaim pesanan.
create or replace function public.track_order(num text, verify text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  o public.orders%rowtype;
  v text := regexp_replace(coalesce(verify, ''), '[\s-]', '', 'g');
begin
  select * into o from public.orders where order_number = upper(trim(coalesce(num, '')));
  if not found or v = '' then return null; end if;
  if (v ~ '^(\+62|62|0)8[0-9]{7,12}$' and o.whatsapp <> ''
      and regexp_replace(regexp_replace(o.whatsapp, '[\s-]', '', 'g'), '^\+?62', '0') = regexp_replace(v, '^\+?62', '0'))
     or (o.mode = 'dinein' and v ~ '^\d{1,3}$' and (v::int)::text = o.table_number) then
    return public.order_json(o) - 'accessToken' - 'whatsapp';
  end if;
  return null;
end $$;

-- ---------- hitung pengunjung katalog ----------
create or replace function public.track_visit() returns void
language sql security definer set search_path = public as $$
  insert into public.page_visits (day, count) values ((now() at time zone 'Asia/Jakarta')::date, 1)
  on conflict (day) do update set count = public.page_visits.count + 1;
$$;

-- ---------- hak akses fungsi ----------
revoke all on function public.place_order(jsonb) from public;
revoke all on function public.get_order(text, text) from public;
revoke all on function public.cancel_order(text) from public, anon;
grant execute on function public.place_order(jsonb) to anon, authenticated;
grant execute on function public.get_order(text, text) to anon, authenticated;
grant execute on function public.cancel_order(text) to authenticated;
revoke all on function public.my_orders() from public, anon;
revoke all on function public.claim_orders(jsonb) from public, anon;
revoke all on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.my_orders() to authenticated;
grant execute on function public.claim_orders(jsonb) to authenticated;
revoke all on function public.admin_list() from public, anon;
revoke all on function public.admin_save(jsonb) from public, anon;
revoke all on function public.admin_remove(uuid) from public, anon;
revoke all on function public.admin_customers() from public, anon;
revoke all on function public.admin_delete_customer(uuid) from public, anon;
grant execute on function public.admin_list() to authenticated;
grant execute on function public.admin_save(jsonb) to authenticated;
grant execute on function public.admin_remove(uuid) to authenticated;
grant execute on function public.admin_customers() to authenticated;
grant execute on function public.admin_delete_customer(uuid) to authenticated;
revoke all on function public.track_order(text, text) from public;
revoke all on function public.track_visit() from public;
grant execute on function public.track_order(text, text) to anon, authenticated;
grant execute on function public.track_visit() to anon, authenticated;
revoke all on function public.orders_guard() from public, anon, authenticated;
revoke all on function public.menu_guard() from public, anon, authenticated;
revoke all on function public.review_fill() from public, anon, authenticated;

-- ---------- Row Level Security ----------
alter table public.settings enable row level security;
alter table public.admins enable row level security;
alter table public.menu_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_counters enable row level security;
alter table public.customers enable row level security;
alter table public.expenses enable row level security;
alter table public.crm_contacts enable row level security;
alter table public.contact_messages enable row level security;
alter table public.reviews enable row level security;
alter table public.page_visits enable row level security;

drop policy if exists "pelanggan baca profil sendiri" on public.customers;
create policy "pelanggan baca profil sendiri" on public.customers for select to authenticated using (id = auth.uid());
drop policy if exists "pelanggan buat profil sendiri" on public.customers;
create policy "pelanggan buat profil sendiri" on public.customers for insert to authenticated with check (id = auth.uid());
drop policy if exists "pelanggan ubah profil sendiri" on public.customers;
create policy "pelanggan ubah profil sendiri" on public.customers for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "settings dibaca semua" on public.settings;
create policy "settings dibaca semua" on public.settings for select using (true);
drop policy if exists "settings diubah admin" on public.settings;
drop policy if exists "settings diubah pemilik" on public.settings;
create policy "settings diubah pemilik" on public.settings for all to authenticated
  using (public.has_role(array['owner'])) with check (public.has_role(array['owner']));

drop policy if exists "admin lihat diri sendiri" on public.admins;
create policy "admin lihat diri sendiri" on public.admins for select to authenticated using (user_id = auth.uid());

drop policy if exists "menu dibaca" on public.menu_items;
create policy "menu dibaca" on public.menu_items for select using (active or public.is_admin());
drop policy if exists "menu dikelola admin" on public.menu_items;
drop policy if exists "menu ditambah pemilik" on public.menu_items;
drop policy if exists "menu dihapus pemilik" on public.menu_items;
drop policy if exists "menu diubah admin" on public.menu_items;
create policy "menu ditambah pemilik" on public.menu_items for insert to authenticated with check (public.has_role(array['owner']));
create policy "menu dihapus pemilik" on public.menu_items for delete to authenticated using (public.has_role(array['owner']));
-- kasir & dapur boleh update, tapi trigger menu_guard membatasi ke stok/tampil
create policy "menu diubah admin" on public.menu_items for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "pesanan dikelola admin" on public.orders;
drop policy if exists "pesanan dibaca admin" on public.orders;
drop policy if exists "pesanan diubah admin" on public.orders;
drop policy if exists "pesanan dihapus pemilik" on public.orders;
create policy "pesanan dibaca admin" on public.orders for select to authenticated using (public.is_admin());
create policy "pesanan diubah admin" on public.orders for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "pesanan dihapus pemilik" on public.orders for delete to authenticated using (public.has_role(array['owner']));
-- order_counters: tanpa policy → hanya bisa diakses lewat place_order.

drop policy if exists "pengeluaran pemilik" on public.expenses;
create policy "pengeluaran pemilik" on public.expenses for all to authenticated
  using (public.has_role(array['owner'])) with check (public.has_role(array['owner']));

drop policy if exists "crm pemilik kasir" on public.crm_contacts;
create policy "crm pemilik kasir" on public.crm_contacts for all to authenticated
  using (public.has_role(array['owner', 'kasir'])) with check (public.has_role(array['owner', 'kasir']));

drop policy if exists "kirim pesan kontak" on public.contact_messages;
create policy "kirim pesan kontak" on public.contact_messages for insert to anon, authenticated with check (status = 'baru');
drop policy if exists "pesan kontak dikelola" on public.contact_messages;
create policy "pesan kontak dikelola" on public.contact_messages for all to authenticated
  using (public.has_role(array['owner', 'kasir'])) with check (public.has_role(array['owner', 'kasir']));

drop policy if exists "ulasan dibaca" on public.reviews;
create policy "ulasan dibaca" on public.reviews for select using (visible or public.has_role(array['owner', 'kasir']));
drop policy if exists "member menulis ulasan" on public.reviews;
create policy "member menulis ulasan" on public.reviews for insert to authenticated with check (customer_id = auth.uid() and visible);
drop policy if exists "ulasan dimoderasi" on public.reviews;
create policy "ulasan dimoderasi" on public.reviews for update to authenticated
  using (public.has_role(array['owner', 'kasir'])) with check (public.has_role(array['owner', 'kasir']));
drop policy if exists "ulasan dihapus" on public.reviews;
create policy "ulasan dihapus" on public.reviews for delete to authenticated using (public.has_role(array['owner', 'kasir']));

drop policy if exists "pengunjung dibaca admin" on public.page_visits;
create policy "pengunjung dibaca admin" on public.page_visits for select to authenticated using (public.is_admin());

-- ---------- realtime ----------
do $$
begin
  begin alter publication supabase_realtime add table public.orders; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.menu_items; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.settings; exception when duplicate_object then null; end;
end $$;

-- =====================================================================
-- SETELAH skema jalan: daftarkan akun PEMILIK pertama.
-- 1. Authentication → Users → Add user (isi email & password pemilik).
-- 2. Jalankan (ganti emailnya):
--
--    insert into public.admins (user_id, name, role)
--    select id, 'Pemilik', 'owner' from auth.users where email = 'pemilik@contoh.com';
--
--    Kasir & dapur berikutnya cukup ditambah dari admin → tab Pengguna
--    (akunnya tetap dibuat dulu di Authentication → Users).
--
-- 3. Authentication → Sign In / Providers: BIARKAN "Allow new users to sign up"
--    menyala, karena pelanggan mendaftar sendiri. Ini aman: akses admin hanya
--    untuk akun yang ada di tabel public.admins.
--    Opsional: matikan "Confirm email" kalau tidak mau pelanggan harus klik
--    link di email sebelum bisa masuk.
-- 4. Authentication → URL Configuration → Site URL: isi alamat web katalog
--    (mis. https://pesan.warjo.id/), dan tambahkan alamat yang sama di
--    "Redirect URLs", supaya link konfirmasi email & lupa password mengarah ke sana.
-- =====================================================================
