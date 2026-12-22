import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  ApiError,
  angkaMin,
  bacaBody,
  bulatkan,
  tanganiError,
  teksOpsional,
  wajibTeks,
} from '../_lib'
import { catatMutasi, cekStokKurang } from '@/lib/ledger'
import type { MutasiHasil } from '@/lib/ledger'
import { hitungBebanResep, hitungBiayaUtilitas } from '@/lib/overhead'
import { formatQty, labelSatuanDasar, teksHargaPerDasar } from '@/lib/satuan'
import type { SatuanDasar } from '@/lib/types'

// GET /api/produksi — riwayat produksi
export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? 30)))
    const items = await db.produksi.findMany({
      include: { produk: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    return NextResponse.json({ items })
  } catch (err) {
    return tanganiError(err)
  }
}

// POST /api/produksi — produksi produk jadi
// Bahan otomatis berkurang ikut resep x jumlah batch.
// Hasil jadi (jumlahHasil) diinput manual karena sering berubah-ubah.
// Biaya gas/listrik/tenaga dihitung otomatis dari tarif yang dapat diaudit.
export async function POST(req: Request) {
  try {
    const body = await bacaBody(req)
    const produkId = wajibTeks(body.produkId, 'Produk')
    const pesananId = teksOpsional(body.pesananId)
    const jumlahRencana = angkaMin(body.jumlahRencana, 'Jumlah batch', 0.1)
    const jumlahHasil = angkaMin(body.jumlahHasil, 'Hasil jadi', 0)
    const catatanHasil = teksOpsional(body.catatanHasil)

    // Override durasi (kalau pengguna ubah dari yang disarankan resep)
    const ovOvenMenit = body.ovenMenit !== undefined ? angkaMin(body.ovenMenit, 'Menit oven', 0) : null
    const ovSuhu = body.suhuRata !== undefined ? angkaMin(body.suhuRata, 'Suhu', 0) : null
    const ovMesinMenit = body.mesinMenit !== undefined ? angkaMin(body.mesinMenit, 'Menit mesin', 0) : null

    const produk = await db.produk.findUnique({
      where: { id: produkId },
      include: {
        resep: {
          include: { items: { include: { bahan: true } }, steps: { orderBy: { urutan: 'asc' } } },
        },
      },
    })
    if (!produk) throw new ApiError('Produk tidak ditemukan', 404)
    if (!produk.resep || produk.resep.items.length === 0) {
      throw new ApiError('Produk ini belum punya resep. Isi dulu komposisi bahan + langkahnya.')
    }

    // Beban dari resep (langkah oven/mixer), bisa dioverride saat produksi
    const bebanResep = hitungBebanResep(produk.resep.steps)
    const ovenMenit = ovOvenMenit ?? bebanResep.ovenMenit
    const suhuRata = ovenMenit > 0 ? (ovSuhu ?? bebanResep.suhuRata ?? 180) : 0
    const mesinMenit = ovMesinMenit ?? bebanResep.mesinMenit
    const menitOven180 = Math.round(ovenMenit * (suhuRata > 0 ? suhuRata / 180 : 0) * 100) / 100

    // Biaya bahan per resep x jumlah batch
    const biayaBahanSatuBatch = produk.resep.items.reduce(
      (a, it) => a + it.qtyDasar * it.bahan.hargaPerDasar,
      0
    )
    const biayaBahan = bulatkan(biayaBahanSatuBatch * jumlahRencana)

    const util = await hitungBiayaUtilitas({ menitOven180, mesinMenit, jumlahRencana })
    const hppTotal = bulatkan(biayaBahan + util.biayaGas + util.biayaListrik + util.biayaTenaga)
    const hppPerUnit = jumlahHasil > 0 ? bulatkan(hppTotal / jumlahHasil) : 0

    const hasil = await db.$transaction(async (tx) => {
      const kebutuhan = produk!.resep!.items.map((it) => ({
        bahanId: it.bahanId,
        qtyDasar: it.qtyDasar * jumlahRencana,
      }))
      const kurang = await cekStokKurang(tx, kebutuhan)
      const peringatan = kurang.map(
        (k) =>
          `${k.bahan.nama} kurang ${formatQty(k.kurang, k.bahan.satuanDasar as SatuanDasar)}`
      )

      const mutasiList: MutasiHasil[] = []
      for (const it of produk!.resep!.items) {
        const qty = bulatkan(it.qtyDasar * jumlahRencana, 3)
        mutasiList.push(
          await catatMutasi(tx, {
            bahanId: it.bahanId,
            tipe: 'KELUAR',
            qty,
            keterangan: `Produksi ${produk!.nama} (${jumlahRencana} batch)`,
            refType: 'PRODUKSI',
            refId: produkId,
          })
        )
      }

      const produksi = await tx.produksi.create({
        data: {
          produkId,
          pesananId,
          jumlahRencana,
          jumlahHasil,
          catatanHasil,
          ovenMenit,
          suhuRata,
          menitOven180,
          mesinMenit,
          biayaBahan,
          biayaGas: util.biayaGas,
          biayaListrik: util.biayaListrik,
          biayaTenaga: util.biayaTenaga,
          hppTotal,
          hppPerUnit,
        },
        include: { produk: true },
      })
      return { produksi, mutasiList, peringatan }
    })

    return NextResponse.json(
      {
        produksi: hasil.produksi,
        peringatan: hasil.peringatan,
        rincian: {
          satuanHasil: labelSatuanDasar[produk.satuanJual === 'PCS' ? 'PCS' : 'PCS'],
          biayaBahan,
          biayaGas: util.biayaGas,
          biayaListrik: util.biayaListrik,
          biayaTenaga: util.biayaTenaga,
          hppTotal,
          hppPerUnit,
          tarifGas: util.tarifGas.tarif,
          sumberGas: util.tarifGas.sumber,
          tarifListrik: util.tarifListrik.tarif,
          sumberListrik: util.tarifListrik.sumber,
          tarifTenaga: util.tarifTenaga.tarif,
          sumberTenaga: util.tarifTenaga.sumber,
          menitOven180,
          mesinMenit,
          teksBahan: produk.resep.items
            .map(
              (it) =>
                `${formatQty(it.qtyDasar * jumlahRencana, it.bahan.satuanDasar as SatuanDasar)} ${it.bahan.nama}`
            )
            .join(', '),
          teksHarga: teksHargaPerDasar(
            produk.resep.items[0]?.bahan.hargaPerDasar ?? 0,
            produk.resep.items[0]?.bahan.satuanDasar as SatuanDasar
          ),
        },
      },
      { status: 201 }
    )
  } catch (err) {
    return tanganiError(err)
  }
}
