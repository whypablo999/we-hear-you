# We Hear You (WHY)

Game rhythm **4-Key vertikal (9:16)** bergaya *Vintage Brass Theater × Street-Art Graffiti* yang otomatis memuat lagu dari repositori GitHub ini dan menyimpan cache di HP supaya terasa secepat game offline (PWA).

## Fitur Utama
- **Desain Panggung 9:16 Responsif:**
  - Piringan hitam berputar di kiri atas (menampilkan cover album lagu bila tersedia).
  - Papan marquee di tengah atas (judul lagu, skor, durasi & progress bar).
  - Tombol pause botol tinta di kanan atas.
  - Pop-up `PERFECT / GREAT / GOOD / MISS` + **Combo** tepat di area spotlight tengah panggung.
  - 4 jalur perspektif berwarna (**Pink `←`**, **Kuning `↓`**, **Cyan `↑`**, **Ungu `→`**) + 4 tombol arcade ber-per multi-touch di bawah.
- **Alur Simpel & Adil untuk Leaderboard:**
  - Nickname → Pilih Lagu + **Speed** (`0.5x`–`3.0x`, tanpa pilihan difficulty) → Main → Pop-up Peringkat (`Retry` / `Try Another Song`).
- **Sistem Grade Akurasi:** `D`, `C`, `B`, `A`, `S`, `SS`, `SSS`, **`SSS+` (Pure 100.00% / All Perfect)**.
- **Leaderboard v1:** Tersimpan lokal per lagu (dengan arsitektur siap sambung ke Supabase/Firebase di v2).
- **Auto-Sync Lagu Flow Music (GitHub Actions):**
  - Upload file audio (`.mp3`/`.ogg`/`.wav`) ke folder `songs/` (tips: tambah `_128bpm` di nama file).
  - GitHub Actions otomatis membuat `songs/manifest.json` & chart 4-key (`songs/charts/*.json`) menggunakan pemisahan **4 pita frekuensi** + anti-tumpuk.
- **Latensi Rendah & Offline-Ready:**
  - Sinkronisasi audio dikunci ke `AudioContext.currentTime`.
  - Slider **Kalibrasi Offset** (`-150ms` s/d `+150ms`) untuk pengguna TWS/Bluetooth.
  - Service Worker otomatis menyimpan lagu ke cache setelah diputar pertama kali.
- **2 Demo Track Bawaan** (`Curtain Call` 120 BPM & `Ink & Brass` 136 BPM) + tombol **Tes MP3 Lokal** langsung dari HP.

## Cara Menambah Lagu Baru
Lihat panduan singkat di [`songs/README.md`](songs/README.md).

## Kontrol PC (Opsional)
- Jalur 1–4: `D` `F` `J` `K` atau tombol panah `←` `↓` `↑` `→`
- Pause: `Esc` atau `P`
