import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  ApiError,
  angkaPositif,
  bacaBody,
  bulatkan,
  tanganiError,
  teksOpsional,
  wajibTeks,
} from '../_lib'
import { catatMutasi, cekStokKurang } from '@/lib/ledger'
import type { MutasiHasil } from '@/lib/ledger'
import { formatQty, labelSatuanDasar } from '@/lib/satuan'
import type { SatuanDasar } from '@/lib/types'

// POST /api/premix — buat premix dari bahan baku (jumlah batch tertentu)
// Efek: tiap komponen KELUAR stok, premix jadi MASUK stok.
// Harga premix per satuan dasar = total biaya komponen / total hasil.
export async function POST(req: Request) {
  try {
    const body = await bacaBody(req)
    const premixId = wajibTeks(body.premixId, 'Premix')
    const jumlahBatch = angkaPositif(body.jumlahBatch, 'Jumlah batch')
    const catatan = teksOpsional(body.catatan)

    const premix = await db.bahan.findUnique({
      where: { id: premixId },
      include: { premixItems: { include: { bahan: true } } },
    })
    if (!premix) throw new ApiError('Premix tidak ditemukan', 404)
    if (premix.tipe !== 'PREMIX') throw new ApiError('Bahan ini bukan premix')
    if (premix.premixItems.length === 0) {
      throw new ApiError('Komposisi premix masih kosong. Isi dulu komposisinya di tab Premix.')
    }
    if (premix.hasilPerBatch <= 0) {
      throw new ApiError('Premix belum punya "hasil per batch". Isi dulu di tab Premix.')
    }

    const kebutuhan = premix.premixItems.map((it) => ({
      bahanId: it.bahanId,
      qtyDasar: it.qtyDasar * jumlahBatch,
    }))

    const hasil = await db.$transaction(async (tx) => {
      const kurang = await cekStokKurang(tx, kebutuhan)
      const peringatan = kurang.map(
        (k) =>
          `${k.bahan.nama} kurang ${formatQty(k.kurang, k.bahan.satuanDasar as SatuanDasar)}`
      )

      let biayaTotal = 0
      const mutasiList: MutasiHasil[] = []
      // Keluarkan bahan baku
      for (const it of premix.premixItems) {
        const qty = bulatkan(it.qtyDasar * jumlahBatch, 3)
        biayaTotal += qty * it.bahan.hargaPerDasar
        mutasiList.push(
          await catatMutasi(tx, {
            bahanId: it.bahanId,
            tipe: 'KELUAR',
            qty,
            keterangan: `Buat premix ${premix.nama} (${jumlahBatch} batch)`,
            refType: 'PREMIX',
            refId: premix.id,
          })
        )
      }
      // Masukkan premix jadi
      const totalHasil = bulatkan(premix.hasilPerBatch * jumlahBatch, 3)
      mutasiList.push(
        await catatMutasi(tx, {
          bahanId: premix.id,
          tipe: 'MASUK',
          qty: totalHasil,
          keterangan: `Hasil buat premix (${jumlahBatch} batch, biaya bahan ${Math.round(biayaTotal)})`,
          refType: 'PREMIX',
          refId: premix.id,
        })
      )
      // Update harga premix per satuan dasar dari biaya komponen terbaru
      const hargaPerDasar = totalHasil > 0 ? bulatkan(biayaTotal / totalHasil, 3) : 0
      await tx.bahan.update({
        where: { id: premix.id },
        data: { hargaPerDasar },
      })

      const premixBaru = await tx.bahan.findUnique({
        where: { id: premix.id },
        include: { premixItems: { include: { bahan: true } }, konversi: true },
      })
      return { premix: premixBaru, mutasi: mutasiList, peringatan, biayaTotal, totalHasil }
    })

    return NextResponse.json({
      premix: hasil.premix,
      peringatan: hasil.peringatan,
      biayaTotal: bulatkan(hasil.biayaTotal),
      totalHasil: hasil.totalHasil,
      satuan: labelSatuanDasar[premix.satuanDasar as SatuanDasar],
    })
  } catch (err) {
    return tanganiError(err)
  }
}
