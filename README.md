# MyExpenses PWA — V2 Offline-First

## Kandungan
- Rekod pendapatan dan perbelanjaan
- Kategori, carian dan penapisan sejarah
- Bajet bulanan RM2,000
- Analisis mengikut kategori
- Simpan gambar resit dalam IndexedDB
- Eksport/import backup JSON termasuk gambar resit
- Service worker untuk cache app shell

## Penting tentang iPhone
PWA perlu dihoskan melalui HTTPS untuk dipasang sebagai aplikasi. Fail ini ialah source bundle, bukan aplikasi App Store dan belum diterbitkan/di-host.

### Cara paling mudah untuk mencuba
1. Muat naik kandungan folder ini ke hosting statik HTTPS yang menyokong fail HTML (contohnya GitHub Pages atau Netlify).
2. Buka URL website tersebut menggunakan Safari pada iPhone.
3. Tekan Share > Add to Home Screen > Add.
4. Buka MyExpenses dari ikon Home Screen.

## Storan dan keselamatan
- Tiada login dan tiada cloud sync.
- Transaksi dan imej resit disimpan dalam IndexedDB pada browser/peranti.
- Bajet disimpan dalam localStorage.
- Data tidak disegerakkan ke peranti lain.
- Eksport backup berkala dan simpan fail JSON di Files/iCloud Drive.
- Jika data website/browser dipadam atau storan dibersihkan oleh iOS, data mungkin hilang.
- Jangan anggap data ini sebagai satu-satunya salinan tanpa backup luaran.

## Nota teknikal
Ini prototaip aplikasi PWA offline-first. Uji fungsi backup/restore dan storan pada peranti sebenar sebelum menggunakannya untuk rekod kewangan penting.
