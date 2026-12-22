import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  ApiError,
  angkaMin,
  bacaBody,
  bulatkan,
  dalamDaftar,
  KONDISI_ALAT,
  tanggalOpsional,
  tanganiError,
  teksOpsional,
  wajibTeks,
} from '../_lib'

// GET /api/alat — inventaris alat
export async function GET() {
  try {
    const items = await db.alat.findMany({ orderBy: { createdAt: 'desc' } })
    return NextResponse.json({ items })
  } catch (err) {
    return tanganiError(err)
  }
}

// POST /api/alat — tambah alat
export async function POST(req: Request) {
  try {
    const body = await bacaBody(req)
    const nama = wajibTeks(body.nama, 'Nama alat')
    const jumlah = angkaMin(body.jumlah ?? 1, 'Jumlah', 1)
    const hargaBeli = body.hargaBeli !== undefined ? angkaMin(body.hargaBeli, 'Harga beli', 0) : null
    const tanggalBeli = tanggalOpsional(body.tanggalBeli, 'Tanggal beli')
    const catatan = teksOpsional(body.catatan)

    const alat = await db.alat.create({
      data: { nama, jumlah: Math.round(jumlah), hargaBeli, tanggalBeli, catatan },
    })
    return NextResponse.json({ alat }, { status: 201 })
  } catch (err) {
    return tanganiError(err)
  }
}

// PATCH /api/alat?id=... — ubah kondisi/jumlah/catatan
export async function PATCH(req: Request) {
  try {
    const body = await bacaBody(req)
    const id = wajibTeks(body.id, 'ID alat')
    const data: Record<string, unknown> = {}
    if (typeof body.nama === 'string' && body.nama.trim()) data.nama = body.nama.trim()
    if (body.jumlah !== undefined) data.jumlah = Math.max(1, Math.round(angkaMin(body.jumlah, 'Jumlah', 1)))
    if (body.kondisi !== undefined) {
      const kondisi = wajibTeks(body.kondisi, 'Kondisi')
      if (!dalamDaftar(kondisi, KONDISI_ALAT)) throw new ApiError('Kondisi tidak valid')
      data.kondisi = kondisi
    }
    if (body.hargaBeli !== undefined) {
      data.hargaBeli = angkaMin(body.hargaBeli, 'Harga beli', 0)
    }
    if (body.catatan !== undefined) data.catatan = teksOpsional(body.catatan)

    const alat = await db.alat.update({ where: { id }, data })
    return NextResponse.json({ alat })
  } catch (err) {
    return tanganiError(err)
  }
}

// DELETE /api/alat?id=...
export async function DELETE(req: Request) {
  try {
    const url = new URL(req.url)
    const id = wajibTeks(url.searchParams.get('id'), 'ID alat')
    await db.alat.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return tanganiError(err)
  }
}
