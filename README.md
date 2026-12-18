# Dapur Roti Bu Sari (hpp-umi)

Aplikasi manajemen toko roti keluarga yang dirancang khusus untuk pengguna usia 50+: huruf besar,
navigasi sederhana (5 menu), satu aksi utama per layar, dan bahasa sehari-hari.

## Fitur

- **Landing page pelanggan**: katalog produk + form pesanan sederhana.
- **Admin 5 bagian**: Beranda, Pesanan, Stok, Produk & Resep, Laporan.
- **Stok real-time (ledger)**: semua perubahan stok hanya lewat `MutasiStok`
  (MASUK / KELUAR / KOREKSI) — tidak ada edit stok langsung.
- **Belanja bahan**: tiap item belanja otomatis jadi MASUK stok + memperbarui harga per satuan
  dasar; konversi satuan (kg/pack/trus) dan **scan nota (OCR)** untuk input cepat.
- **Premix = perancang komposisi**: premix baru hanya definisi (nama + satuan), lalu komposisi
  dirancang dari bahan baku (autocomplete). **Hasil premix per batch dihitung otomatis** dari
  total takaran komposisi — tidak diisi manual.
- **Resep = komposisi + langkah**: komposisi bahan/premix per batch dan langkah-langkah
  (durasi, mesin OVEN/MIXER, suhu oven). Judul langkah opsional — otomatis bernomor.
- **Produksi**: hasil jadi (pcs) diinput manual karena sering berubah; bahan berkurang otomatis
  ikut resep.
- **HPP otomatis & dapat diaudit**: biaya bahan + gas (menit oven 180C) + listrik (menit mesin)
  + tenaga, memakai tarif dari data Pengeluaran nyata (`TarifOverhead`).
- **Pesanan & tagihan**: status alur MASUK → DITERIMA → DIPRODUKSI → SIAP → SELESAI; tagihan
  dihitung dari pembayaran (BELUM/SEBAGIAN/LUNAS), DP otomatis.

## Domain (8 prinsip)

1. Stok hanya berubah lewat ledger `MutasiStok`.
2. Belanja = sumber MASUK stok + update harga terbaru.
3. Produksi = sumber KELUAR bahan (ikut resep), hasil jadi manual.
4. Buat premix = KELUAR bahan baku + MASUK premix.
5. HPP selalu dihitung, tidak pernah diisi manual.
6. Tagihan = derivasi Pembayaran.
7. Alat bukan habis pakai — tidak masuk ledger.
8. Pengeluaran (gas/listrik/tenaga) terpisah dari Belanja bahan.

## Teknologi

Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · shadcn/ui · Prisma + SQLite ·
TanStack Query · sonner toast · Lucide icons.

## Menjalankan

```bash
bun install
bunx prisma db push        # buat database SQLite
bun run seed               # data contoh (opsional)
bun run dev                # http://localhost:3000
```

Atur `DATABASE_URL` di `.env` (contoh: `file:./db/custom.db`).

> Catatan: file gambar di `public/images/` (hero, foto produk) tidak disertakan di repo ini
> karena biner — simpan PNG dengan nama yang sama agar tampilan utuh.

## Struktur penting

```
src/app/api/          18 REST endpoints (bahan, premix, belanja, produksi, pesanan, ...)
src/lib/ledger.ts     helper transaksional MutasiStok
src/lib/overhead.ts   hitung tarif & biaya gas/listrik/tenaga
src/components/admin/ 5 section admin + dialog premix/resep/belanja
src/components/landing/ landing page pelanggan
prisma/schema.prisma  14 model domain
```
