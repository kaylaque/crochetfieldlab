# Catatan pembicara

Sumber produk: `main` pada `fd8fb70`. Durasi sekitar 6 menit 40 detik. Saat demonstrasi, buka deck dan workshop dari server preview `main` yang sama; link relatif pada deck mengikuti server tempat deck disajikan.

## 1. Belajar Python dari merajut — 45 detik

- Tujuan kami adalah belajar vibe coding dan Python melalui sesuatu yang dekat dengan kami: merajut. Ini cerita dan niat pembuat, bukan klaim hasil belajar yang sudah diukur.
- PyLadies Yogyakarta menghadirkan Crochet Field Lab sebagai eksperimen crochet dan coding. Perkenalkan Qiblattul dan Kayla.
- Lanjutkan: bagaimana pengalaman belajar itu dibuat seperti permainan?

## 2. Satu latihan, satu level — 75 detik

- Workshop memecah latihan menjadi enam level: halo tangan, pegang hakpen, slip knot, chain stitch, 11 chains, dan bonus single crochet.
- Tunjukkan panduan dan kamera. Contoh slip knot: lihat demonstrasi, coba gerakan, lalu minta helper memeriksa jika diminta. CLEAR menandai progres, bukan penguasaan yang diukur.
- Level kamera menggunakan hold atau pencocokan sub-langkah sesuai tahap; beberapa tahap memerlukan konfirmasi helper. Jangan menjanjikan setiap tahap memakai aturan yang sama.
- Lanjutkan: setelah sebuah tahap, bagaimana jejaknya bisa dilihat kembali?
- Sumber: `main:workshop.js` LEVELS, `levelUp`, `matchStep`; commit `6d72f4d` dan `fd8fb70`. Gambar: tampilan workshop `fd8fb70` dengan profil demo. Demonstrasi langsung memerlukan kamera dan helper; gunakan gambar bila tidak tersedia.

## 3. Jurnal dan foto — 60 detik

- My Journal menampilkan level yang selesai, jumlah chain yang dimasukkan manual, serta aktivitas terbaru. Data progres tersimpan di browser yang sama, bukan tersinkron antarperangkat.
- Setelah finish, photo booth memberi hitung mundur, bingkai, pilihan foto ulang, dan unduh PNG. Foto adalah kenang-kenangan terpisah, bukan entri jurnal atau unggahan otomatis.
- Bagian foto di slide adalah ilustrasi alur, bukan tangkapan layar booth. Finish tidak dicapai dengan melewati helper.
- Lanjutkan: apa yang sebenarnya bisa dibaca oleh kamera?
- Sumber: `main:workshop.js` `journal`, `showJournal`, `takePhoto`, dan `downloadPhoto`; commit `fd8fb70`. Gambar jurnal diambil dari `fd8fb70` dengan profil demo.

## 4. Kamera, Python, dan manusia — 95 detik

- Kamera memberi gambar kepada MediaPipe Hand Landmarker yang memperkirakan titik-titik pada tangan.
- Pyodide menjalankan aturan Python yang dapat diedit di browser; ada fallback JavaScript. Pada tahap yang didukung, matcher JavaScript terpisah membandingkan pose yang dinormalisasi dengan contoh coach di `steps.json`. Parameter TOLERANSI mengubah kelonggaran.
- Pencocokan pose bukan pengenalan bentuk benang atau kebenaran stitch. Helper mengonfirmasi hasil fisik saat diminta; peserta menambah hitungan chain secara manual.
- Lanjutkan: bagaimana kami memilih dan membangun pengalaman ini?
- Sumber: `main:workshop.js` `checkPose`, `matchStep`, `runRules`; `main:rules.py`, `main:scripts/build_steps.py`; commit `fd8fb70`.

## 5. Dari cerita ke eksperimen — 95 detik

- Menurut cerita pembuat, ide dibicarakan lewat mikrofon ChatGPT. Kami mengumpulkan dan mengekspor referensi, menyusun spesifikasi, lalu memperbaiki kode dan desain di CLI bersama Qiblattul. AI membantu, manusia menentukan arah dan memeriksa hasil.
- Satu contoh keputusan yang terdokumentasi: panduan gerakan ilustratif diganti dengan video tangan asli yang bisa diulang. Desain memisahkan posisi video dari hitungan dan penyelesaian, jadi menonton tidak otomatis menambah progres.
- Arsitektur memisahkan tampilan aplikasi, pemutar video, pelacakan dan aturan, serta penyimpanan progres. Masing-masing punya tanggung jawab yang berbeda.
- Lanjutkan ke workshop: pilih satu level dan lihat jejaknya di jurnal.
- Sumber: desain dan rencana gerakan `be995d7`, `cfbbc36`; implementasi `c820d4b`, `9dca0ba`; spesifikasi dan rencana pemutaran video `main:docs/superpowers/specs/2026-11-24-course-stage-playback-design.md` dan `main:docs/superpowers/plans/2026-11-24-course-video-playback.md`; implementasi `350e6af`. Tutorial asli: https://www.youtube.com/watch?v=aAxGTnVNJiE

## 6. Mulai satu level — 30 detik

- Siapkan benang dan hakpen. Buka workshop, coba satu level, dan lihat My Journal. Foto finish bisa diambil jika peserta memilihnya.

## Aset

- Logo di repo: `assets/pyladies-yogyakarta.png`; gaya: `main:DESIGN_SYSTEM.md`.
- DM Sans dan Press Start 2P: Google Fonts, lisensi SIL Open Font License di `presentation/assets/`.
- Penjelasan AI berasal dari pembuat; sumber kode mendukung deskripsi implementasi, bukan membuktikan hasil belajar peserta.
