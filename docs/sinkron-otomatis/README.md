# Sinkron otomatis paket MU Travel

- `index.ts` = Supabase Edge Function `sinkron-paket`.
- Membaca https://travelmunyata.com/layanan dan halaman detail tiap paket.
- Upsert ke `mu_paket` berdasarkan `departure_id`; paket hilang dari web resmi
  dinonaktifkan, tidak dihapus.
- Konflik tanggal daftar vs detail -> `perlu_verifikasi` (tidak tampil publik).
- Harga tidak wajar (tidak berakhiran ribuan) dikosongkan + dicatat.
- Setiap jalan dicatat di `mu_sinkron_log`; pemicu publik dibatasi 1x/10 menit.
- `jadwal-sinkron.sql` = pg_cron 05.00/11.00/17.00/23.00 WIB.
- Uji baca tanpa menulis database: buka function dengan `?dry=1`.
