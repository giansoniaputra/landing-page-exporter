# Landing Page Exporter

Ekstensi Chrome (Manifest V3) untuk **menyalin / mengekspor sebuah landing page lengkap
beserta asetnya** — CSS, gambar, font, JavaScript, favicon — dalam dua format:

| Mode | Hasil | Kegunaan |
|------|-------|----------|
| **Satu file HTML** | `landingpage_<host>_<tanggal>.html` — semua aset ditanam sebagai `data:` URI | Portabel, cukup satu file, bisa dibuka offline langsung |
| **Arsip ZIP** | `landingpage_<host>_<tanggal>.zip` berisi `index.html` + folder `assets/` (`css/`, `js/`, `img/`, `fonts/`, `media/`) | Struktur rapi untuk diedit ulang / dijadikan template |

## Cara memasang (Load unpacked)

1. Buka `chrome://extensions` di Chrome atau Edge.
2. Aktifkan **Developer mode** (pojok kanan atas).
3. Klik **Load unpacked** dan pilih folder `landing-page-exporter/` ini.
4. Sematkan ikonnya lewat menu puzzle di toolbar.

## Cara pakai

1. Buka landing page yang ingin disalin.
2. Klik ikon ekstensi.
3. Pilih format dan opsi:
   - **Sertakan JavaScript** — ikut mengambil `<script src>`.
   - **Tanam isi JS ke HTML** — hanya untuk mode satu file; menuliskan kode JS
     langsung ke dalam `<script>` alih-alih `data:` URI.
   - **Jadikan tautan navigasi absolut** — `href`/`action` diubah ke URL penuh
     supaya link tetap berfungsi dari salinan.
   - **Batas ukuran per-aset** — aset yang lebih besar dari nilai ini dilewati
     (URL aslinya dipertahankan). Isi `0` untuk tanpa batas.
4. Klik **Ekspor halaman ini**. Berkas akan otomatis terunduh, dan ringkasan
   (aset tersimpan / gagal / dilewati) ditampilkan di popup.

## Apa saja yang ikut diambil

- DOM yang sudah ter-render (bukan sekadar HTML mentah dari server).
- `<link rel="stylesheet">` — di-fetch, `@import` di-inline rekursif, semua
  `url(...)` di dalam CSS (termasuk `@font-face` dan `background-image`) ikut diselesaikan.
- `<style>` dan atribut `style="..."` inline.
- `<img>` (termasuk `srcset`), `<picture>/<source>`, `<video>/<audio>/<track>`,
  `poster`, `<object>/<embed>`, `<input type="image">`.
- `favicon`, `apple-touch-icon`, `mask-icon`, dan `<link rel="preload">`
  (font/gambar/script).
- Atribut lazy-load umum (`data-src`, `data-srcset`) dipromosikan otomatis.
- Meta `Content-Security-Policy` dan tag `<base>` dibuang agar aset `data:` URI
  bisa dimuat pada salinan.

## Cara kerja singkat

`content.js` mengkloning `document.documentElement`, mengumpulkan semua URL aset,
lalu meminta `background.js` (service worker) melakukan `fetch` — service worker
punya `host_permissions` sehingga bisa menembus CORS. Aset dikembalikan sebagai
base64, kemudian di-inline (mode HTML) atau ditulis ke folder `assets/` memakai
penulis ZIP mini di `lib/zip.js` (metode STORE, tanpa kompresi, tanpa dependensi).

## Batasan yang diketahui

- Konten yang dirender belakangan oleh JS setelah snapshot tidak ikut terekam.
- `background-image` yang di-set murni lewat JS (bukan lewat CSS/atribut style)
  tidak terdeteksi.
- Aset dari `<iframe>` lintas-origin tidak bisa diambil.
- Halaman internal browser (`chrome://`, `edge://`, Web Store) tidak didukung.
- Sprite SVG eksternal (`<use href="sprite.svg#id">`) tidak di-inline.
- Mode "tanam isi JS" bisa membuat halaman rusak jika script memakai
  `document.write` atau bergantung pada urutan eksekusi yang ketat.

## Struktur berkas

```
landing-page-exporter/
├── manifest.json      Manifest V3
├── background.js      service worker — proxy fetch aset
├── content.js         logika ekstraksi + penulisan ulang + unduh
├── lib/zip.js         penulis ZIP minimal (STORE)
├── popup.html/.css/.js  antarmuka
└── icons/             ikon 16/48/128
```
