import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  ApiError,
  bacaBody,
  dalamDaftar,
  tanganiError,
  angka,
  angkaPositif,
  bulatkan,
  teksOpsional,
  wajibTeks,
  SATUAN_DASAR,
  TIPE_BAHAN,
} from '../_lib'
import { catatMutasi } from '@/lib/ledger'

// GET /api/bahan — daftar semua bahan + premix (dengan konversi & komposisi premix)
export async function GET() {
  try {
    const items = await db.bahan.findMany({
      include: {
        konversi: true,
        premixItems: { include: { bahan: true } },
      },
      orderBy: [{ tipe: 'asc' }, { nama: 'asc' }],
    })
    return NextResponse.json({ items })
  } catch (err) {
    return tanganiError(err)
  }
}

// POST /api/bahan — tambah bahan/premix baru
export async function POST(req: Request) {
  try {
    const body = await bacaBody(req)
    const nama = wajibTeks(body.nama, 'Nama bahan')
    const tipe = wajibTeks(body.tipe, 'Tipe')
    if (!dalamDaftar(tipe, TIPE_BAHAN)) throw new ApiError('Tipe harus BAHAN atau PREMIX')
    const satuanDasar = wajibTeks(body.satuanDasar, 'Satuan dasar')
    if (!dalamDaftar(satuanDasar, SATUAN_DASAR))
      throw new ApiError('Satuan dasar harus GR, ML, atau PCS')
    const stokMinimal = angka(body.stokMinimal ?? 0, 'Stok minimal')
    const hasilPerBatch = angka(body.hasilPerBatch ?? 0, 'Hasil per batch')
    const stokAwal = angka(body.stokAwal ?? 0, 'Stok awal')

    const sudahAda = await db.bahan.findUnique({ where: { nama } })
    if (sudahAda) throw new ApiError(`Bahan "${nama}" sudah ada`)

    // Premix boleh dibuat sebagai DEFINISI dulu (nama + satuan). Komposisi &
    // hasil per batch dirancang setelahnya lewat perancang komposisi premix.

    const bahan = await db.$transaction(async (tx) => {
      const baru = await tx.bahan.create({
        data: {
          nama,
          tipe,
          satuanDasar,
          stokMinimal: Math.max(0, stokMinimal),
          hasilPerBatch: tipe === 'PREMIX' ? Math.max(0, hasilPerBatch) : 0,
        },
      })
      // Konversi satuan kustom (misal 1 PACK = 500 gr)
      const konversi = Array.isArray(body.konversi) ? body.konversi : []
      for (const k of konversi as Record<string, unknown>[]) {
        const satuan = wajibTeks(k.satuan, 'Satuan konversi')
        const faktor = angkaPositif(k.faktor, 'Faktor konversi')
        if (satuan === satuanDasar) continue
        await tx.satuanKonversi.create({
          data: { bahanId: baru.id, satuan, faktor: bulatkan(faktor, 4) },
        })
      }
      if (stokAwal !== 0) {
        await catatMutasi(tx, {
          bahanId: baru.id,
          tipe: 'KOREKSI',
          qty: stokAwal,
          keterangan: 'Stok awal saat menambah bahan',
          refType: 'KOREKSI',
        })
      }
      return tx.bahan.findUnique({
        where: { id: baru.id },
        include: { konversi: true, premixItems: { include: { bahan: true } } },
      })
    })

    return NextResponse.json({ bahan }, { status: 201 })
  } catch (err) {
    return tanganiError(err)
  }
}

// PATCH /api/bahan?id=... — ubah nama/stokMinimal/konversi/hasilPerBatch
export async function PATCH(req: Request) {
  try {
    const body = await bacaBody(req)
    const id = wajibTeks(body.id, 'ID bahan')
    const lama = await db.bahan.findUnique({ where: { id } })
    if (!lama) throw new ApiError('Bahan tidak ditemukan', 404)

    const data: Record<string, unknown> = {}
    if (typeof body.nama === 'string' && body.nama.trim()) {
      const namaBaru = body.nama.trim()
      if (namaBaru !== lama.nama) {
        const bentrok = await db.bahan.findUnique({ where: { nama: namaBaru } })
        if (bentrok) throw new ApiError(`Bahan "${namaBaru}" sudah ada`)
        data.nama = namaBaru
      }
    }
    if (body.stokMinimal !== undefined) {
      data.stokMinimal = Math.max(0, angka(body.stokMinimal, 'Stok minimal'))
    }
    if (body.hasilPerBatch !== undefined) {
      data.hasilPerBatch = Math.max(0, angka(body.hasilPerBatch, 'Hasil per batch'))
    }
    if (body.aktif !== undefined) data.aktif = Boolean(body.aktif)

    const konversi = Array.isArray(body.konversi) ? body.konversi : null
    await db.$transaction(async (tx) => {
      if (konversi) {
        await tx.satuanKonversi.deleteMany({ where: { bahanId: id } })
        for (const k of konversi as Record<string, unknown>[]) {
          const satuan = wajibTeks(k.satuan, 'Satuan konversi')
          const faktor = angkaPositif(k.faktor, 'Faktor konversi')
          if (satuan === lama.satuanDasar) continue
          await tx.satuanKonversi.create({
            data: { bahanId: id, satuan, faktor: bulatkan(faktor, 4) },
          })
        }
      }
      if (Object.keys(data).length > 0) {
        await tx.bahan.update({ where: { id }, data })
      }
    })

    const bahan = await db.bahan.findUnique({
      where: { id },
      include: { konversi: true, premixItems: { include: { bahan: true } } },
    })
    return NextResponse.json({ bahan })
  } catch (err) {
    return tanganiError(err)
  }
}

// DELETE /api/bahan?id=... — hapus bahan (ditolak kalau sudah dipakai)
export async function DELETE(req: Request) {
  try {
    const url = new URL(req.url)
    const id = wajibTeks(url.searchParams.get('id'), 'ID bahan')
    const dipakai =
      (await db.mutasiStok.count({ where: { bahanId: id } })) +
      (await db.resepItem.count({ where: { bahanId: id } })) +
      (await db.premixItem.count({
        where: { OR: [{ premixId: id }, { bahanId: id }] },
      })) +
      (await db.belanjaItem.count({ where: { bahanId: id } }))
    if (dipakai > 0) {
      await db.bahan.update({ where: { id }, data: { aktif: false } })
      return NextResponse.json({
        ok: true,
        nonaktifkan: true,
        message: 'Bahan sudah dipakai, jadi dinonaktifkan saja',
      })
    }
    await db.bahan.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return tanganiError(err)
  }
}
