import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  ApiError,
  angkaMin,
  bacaBody,
  tanganiError,
  teksOpsional,
  wajibTeks,
} from '../../_lib'
import { catatMutasi } from '@/lib/ledger'

// POST /api/mutasi/koreksi — betulkan stok agar sama dengan hasil hitung fisik
// Body: { bahanId, stokBaru, keterangan? }
export async function POST(req: Request) {
  try {
    const body = await bacaBody(req)
    const bahanId = wajibTeks(body.bahanId, 'Bahan')
    const stokBaru = angkaMin(body.stokBaru, 'Stok baru', 0)
    const keterangan = teksOpsional(body.keterangan)

    const bahan = await db.bahan.findUnique({ where: { id: bahanId } })
    if (!bahan) throw new ApiError('Bahan tidak ditemukan', 404)

    const hasil = await db.$transaction(async (tx) => {
      const m = await tx.bahan.findUnique({ where: { id: bahanId } })
      if (!m) throw new ApiError('Bahan tidak ditemukan', 404)
      const delta = stokBaru - m.stokDasar
      return catatMutasi(tx, {
        bahanId,
        tipe: 'KOREKSI',
        qty: delta,
        keterangan: keterangan ?? 'Koreksi stok hasil hitung fisik',
        refType: 'KOREKSI',
      })
    })

    const bahanBaru = await db.bahan.findUnique({ where: { id: bahanId } })
    return NextResponse.json({ mutasi: hasil, bahan: bahanBaru })
  } catch (err) {
    return tanganiError(err)
  }
}
