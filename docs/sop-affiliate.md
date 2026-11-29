# SOP Affiliate & KOL Agent

Berlaku untuk OpenBot LASHEOUL, divisi Affiliate. Angka dihitung di kode. LLM tidak menghitung rasio, umur sampel, atau stok.

## Siapa yang boleh menyetujui

| Aksi | Yang boleh klik Setuju & Eksekusi |
| --- | --- |
| Kirim sampel pertama | Affiliate Specialist, Manager, Owner |
| Follow-up chat H+3 / H+7 | Affiliate Specialist, Manager, Owner |
| Komisi khusus, reward/challenge, kolaborasi eksklusif, sampel tambahan | Manager atau Owner |

Klik dari `open_id` yang tidak ada di `LARK_ROLE_MAP` ditolak. Status kartu tetap Menunggu supaya Manager bisa mengklik.

## Creator Hunter (Kaloboost)

Prospek masuk dari Kaloboost dengan status reachout `Prospek`. Handle yang sudah ada tidak ditimpa. Agent menulis draf reachout bahasa Indonesia. Kirim hanya setelah Affiliate Specialist klik Setuju, lewat Kaloboost, dan terhitung di batas kirim harian. Chat TikTok Seller Center tidak dipakai untuk prospek karena yang tersedia baru username, bukan TikTok Open ID. Balasan yang terbaca mengubah status menjadi Dibalas.

## Kirim sampel

1. Agent (nanti) atau `POST /api/tools/propose` dengan `actionType: sample_send` menulis baris audit berstatus Menunggu dan mengirim kartu ke `#ops-affiliate`.
2. Jika SKU sampel level Hero dan `Stok Ready` di bawah `Batas Stok 95`, kartu memuat **PERINGATAN STOK**. Ini peringatan, bukan blokir. Specialist tetap boleh menyetujui.
3. Hero yang `Batas Stok 95`-nya kosong juga diperingatkan. Jangan dianggap aman.
4. Setuju mengubah `Status Approve` menjadi Disetujui. Server tidak memanggil kurir dan tidak mengirim chat.
5. Edit Draf mengubah status menjadi Revisi. Tolak mengubah status menjadi Ditolak. Keduanya tidak mengirim apa pun.

## Kejar konten

Umur dihitung sebagai selisih tanggal kalender di **Asia/Jakarta** sejak `Tgl Terima`.

- Video dianggap sudah tayang jika `Status Video` = Tayang atau `Link Video` terisi. Tidak ada follow-up.
- Umur >= 7 hari dan H+7 belum terkirim, menunggu, atau ditolak: siapkan draf H+7.
- Selain itu, umur >= 3 hari dan H+3 masih Belum: siapkan draf H+3.
- Jika sudah lewat H+7 dan H+3 belum pernah dikirim, yang diajukan hanya H+7.
- Draf yang tampil di kartu adalah teks yang disimpan di audit. Yang dikirim ke TikTok adalah teks itu, bukan draf baru.
- Chat TikTok hanya jalan setelah Setuju & Eksekusi, dan hanya lewat Affiliate Seller IM (`creator_open_id` di kolom TikTok Open ID).
- Batas kirim default 20 pesan sukses per hari Jakarta. Ubah lewat `AFFILIATE_DAILY_SEND_CAP`.
- Tanpa baris audit berstatus disetujui, fungsi kirim tidak dipanggil.

## Stop vs Scale

Rumus, setelah umur sampel >= 14 hari kalender (H+14):

`rasio = GMV / biaya sampel`

- biaya kosong atau <= 0: **Belum**. Tidak dibagi.
- GMV negatif atau bukan angka: **Belum**.
- umur < 14 hari: **Belum**, meskipun rasio sudah besar. Rasio boleh ditampilkan, keputusan tidak diambil.
- rasio < 1: **Stop**
- rasio > 3: **Scale**
- selain itu, termasuk persis 1 dan persis 3: **Monitor**

GMV yang dipakai adalah angka di kolom `GMV` pada tracker. Konektor Kalodata mengisi kolom itu dari halaman creator. Kalodata tidak punya API publik; angka itu adalah apa yang tampil di halaman, dan harus dicek apakah sudah jendela 14 hari sebelum dipakai sebagai keputusan final.

Aksi scaling (komisi khusus, reward/challenge, kolaborasi eksklusif, sampel tambahan) hanya dieksekusi jika kalkulator mengembalikan Scale **dan** pengklik adalah Manager atau Owner. Hasil Monitor, Stop, atau Belum menulis status Error dan tidak mengubah Treatment.

Eksekusi scaling pada build ini mencatat Treatment = Scale dan rasionya. API komisi TikTok Shop belum disambungkan.

## Otak agent

Setelah sinkron 08:00 dan 16:00 WIB, agent membaca tracker dan mengklasifikasi tiap creator di kode: menunggu balasan, deal Live/Content, sampel dikirim, sampel diterima, H+3, H+7, sudah tayang, Stop, Monitor, atau Scale. Model hanya menulis kalimat. Kartu approval tetap wajib sebelum chat atau perubahan treatment. Monitor tidak membuat kartu. Batas kirim harian juga membatasi jumlah kartu follow-up yang antre.

## Rem

- `/stop-agent` di grup tempat bot berada menghentikan proposal baru dan menolak eksekusi. Baca data tetap boleh.
- `/start-agent` menghidupkan lagi. Hanya Manager atau Owner.
- Token baca (`OPENBOT_READ_TOKEN`) tidak bisa memanggil route eksekusi.
- Alert RPA tetap dikirim saat job Kalodata gagal, termasuk kalau penyebabnya login mati, captcha, atau struktur halaman berubah. Job Kalodata lalu dijeda sampai `/resume-rpa`.
