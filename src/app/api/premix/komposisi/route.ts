import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  ApiError,
  angkaMin,
  bacaBody,
  bulatkan,
  tanganiError,
  wajibTeks,
} from '../../_lib'

// PUT /api/premix/komposisi — isi komposisi premix (gabungan bahan baku per 1 batch)
// Body: { premixId, items: [{bahanId, qtyDasar}] }
// Hasil premix per batch TIDAK diisi pengguna: otomatis = total takaran semua bahan
// di komposisi (gr/ml), sehingga tidak mungkin beda dengan isi komposisinya.
export async function PUT(req: Request) {
  try {
    const body = await bacaBody(req)
    const premixId = wajibTeks(body.premixId, 'Premix')

    const premix = await db.bahan.findUnique({ where: { id: premixId } })
    if (!premix) throw new ApiError('Premix tidak ditemukan', 404)
    if (premix.tipe !== 'PREMIX') throw new ApiError('Bahan ini bukan premix')

    const rawItems = Array.isArray(body.items) ? body.items : []
    const items: { bahanId: string; qtyDasar: number }[] = []
    const idSet = new Set<string>()
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') throw new ApiError('Item komposisi tidak valid')
      const r = raw as Record<string, unknown>
      const bahanId = wajibTeks(r.bahanId, 'Bahan komposisi')
      const qtyDasar = angkaMin(r.qtyDasar, 'Jumlah bahan', 0.001)
      if (bahanId === premixId) {
        throw new ApiError('Premix tidak boleh menyusun dirinya sendiri')
      }
      if (idSet.has(bahanId)) throw new ApiError('Ada bahan dimasukkan dua kali')
      idSet.add(bahanId)
      items.push({ bahanId, qtyDasar: bulatkan(qtyDasar, 3) })
    }
    if (items.length === 0) {
      throw new ApiError('Komposisi minimal satu bahan baku. Contoh: 500 gr Terigu.')
    }
    const ada = await db.bahan.findMany({ where: { id: { in: items.map((i) => i.bahanId) } } })
    if (ada.length !== idSet.size) throw new ApiError('Ada bahan yang tidak ditemukan')

    // Hasil premix = total takaran komposisi (otomatis, bukan input pengguna)
    const totalHasil = bulatkan(items.reduce((a, it) => a + it.qtyDasar, 0), 3)
    if (totalHasil <= 0) {
      throw new ApiError('Total takaran komposisi harus lebih dari 0')
    }

    const premixBaru = await db.$transaction(async (tx) => {
      await tx.premixItem.deleteMany({ where: { premixId } })
      for (const it of items) {
        await tx.premixItem.create({ data: { bahanId: it.bahanId, qtyDasar: it.qtyDasar, premixId } })
      }
      return tx.bahan.update({
        where: { id: premixId },
        data: { hasilPerBatch: totalHasil },
        include: { premixItems: { include: { bahan: true } }, konversi: true },
      })
    })

    return NextResponse.json({ premix: premixBaru, totalHasil })
  } catch (err) {
    return tanganiError(err)
  }
}
