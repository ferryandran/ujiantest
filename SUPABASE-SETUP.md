# Menyiapkan Supabase untuk RuangUji

1. Buat project Supabase, lalu buka **SQL Editor** dan jalankan seluruh isi `supabase-schema.sql`.
2. Di **Authentication → Users**, buat pengguna admin dengan email dan password. Aktifkan konfirmasi email saat membuat pengguna jika opsi itu tersedia.
3. Tambahkan pengguna tersebut ke daftar admin melalui SQL Editor. Ganti email contoh dengan email admin:

```sql
insert into public.ruanguji_admins (user_id)
select id from auth.users where email = 'admin@contoh.com'
on conflict (user_id) do nothing;
```

4. Ambil **Project URL** dan **anon/publishable key** dari Project Settings → API. Masukkan ke `supabase-config.js`.
5. Buka `admin.html`, login memakai email/password Supabase Auth, lalu simpan informasi ujian dan bank soal. Peserta membuka `ruanguji.html`, memasukkan nama dan nomor absen, lalu mengerjakan ujian. Hasil dan kunci jawaban akan masuk ke Supabase dan terlihat di panel admin.

Gunakan hanya anon/publishable key di `supabase-config.js`. Jangan masukkan `service_role` atau secret key ke file HTML/JavaScript.
