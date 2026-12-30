# Folder Lagu — We Hear You (WHY)

Upload lagu **Flow Music** (`.mp3`, `.ogg`, `.wav`, `.m4a`) langsung ke folder `songs/` ini!

## Format Nama File (Direkomendasikan)
Tambahkan `_XXXbpm` di akhir nama file supaya generator otomatis mengunci ketukan secara presisi:
```text
songs/neon-skyline_128bpm.mp3
songs/midnight-bounce_110bpm.ogg
songs/stage-fire_140bpm.wav
```

## Cover Album (Opsional)
Kalau punya cover lagu, simpan di folder `songs/covers/` dengan **nama yang sama** (format `.webp`, `.png`, atau `.jpg`):
```text
songs/covers/neon-skyline.webp
```
Jika tidak ada cover, piringan hitam (vinyl) di game otomatis memakai label warna-warni bawaan WHY!

## Apa yang Terjadi Setelah Upload?
1. **GitHub Actions** (`Sync Songs & Generate 4-Key Charts`) akan otomatis berjalan.
2. Ia menganalisis **4 pita frekuensi** lagu:
   - **Key 1 (Pink `←`)**: Kick / Sub-Bass (`60–180 Hz`)
   - **Key 2 (Kuning `↓`)**: Snare / Clap (`180–600 Hz`)
   - **Key 3 (Cyan `↑`)**: Lead / Melodi Utama (`600–2500 Hz`)
   - **Key 4 (Ungu `→`)**: Hi-Hat / High Synth (`2500–8000 Hz`)
3. File `songs/manifest.json` dan beatmap `songs/charts/<nama-lagu>.json` otomatis diperbarui dengan aturan anti-tumpuk (maksimal 2 note bersamaan untuk kenyamanan 2 jempol).
4. Buka/refresh game di HP — **lagu barumu langsung muncul dan siap dimainkan!**
