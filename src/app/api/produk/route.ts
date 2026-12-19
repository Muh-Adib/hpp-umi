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

// GET /api/produk — daftar produk + resep (komposisi + langkah) + bahan
export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const hanyaAktif = url.searchParams.get('aktif') === '1'
    const items = await db.produk.findMany({
      where: hanyaAktif ? { aktif: true } : undefined,
      include: {
        resep: {
          include: {
            items: { include: { bahan: true } },
            steps: { orderBy: { urutan: 'asc' } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    })
    return NextResponse.json({ items })
  } catch (err) {
    return tanganiError(err)
  }
}

// POST /api/produk — tambah produk baru
export async function POST(req: Request) {
  try {
    const body = await bacaBody(req)
    const nama = wajibTeks(body.nama, 'Nama produk')
    const hargaJual = angkaMin(body.hargaJual, 'Harga jual', 0)
    const satuanJual = teksOpsional(body.satuanJual) ?? 'PCS'
    const deskripsi = teksOpsional(body.deskripsi)
    const fotoUrl = teksOpsional(body.fotoUrl)

    const produk = await db.produk.create({
      data: {
        nama,
        hargaJual: bulatkan(hargaJual),
        satuanJual,
        deskripsi,
        fotoUrl,
      },
      include: { resep: { include: { items: { include: { bahan: true } }, steps: true } } },
    })
    return NextResponse.json({ produk }, { status: 201 })
  } catch (err) {
    return tanganiError(err)
  }
}
