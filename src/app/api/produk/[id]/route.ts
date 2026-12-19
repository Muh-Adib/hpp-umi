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
} from '../../_lib'

// PATCH /api/produk/[id] — ubah produk
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await bacaBody(req)
    const lama = await db.produk.findUnique({ where: { id } })
    if (!lama) throw new ApiError('Produk tidak ditemukan', 404)

    const data: Record<string, unknown> = {}
    if (typeof body.nama === 'string' && body.nama.trim()) data.nama = body.nama.trim()
    if (body.hargaJual !== undefined) {
      data.hargaJual = bulatkan(angkaMin(body.hargaJual, 'Harga jual', 0))
    }
    if (body.satuanJual !== undefined) {
      data.satuanJual = teksOpsional(body.satuanJual) ?? 'PCS'
    }
    if (body.deskripsi !== undefined) data.deskripsi = teksOpsional(body.deskripsi)
    if (body.fotoUrl !== undefined) data.fotoUrl = teksOpsional(body.fotoUrl)
    if (body.aktif !== undefined) data.aktif = Boolean(body.aktif)

    const produk = await db.produk.update({
      where: { id },
      data,
      include: {
        resep: { include: { items: { include: { bahan: true } }, steps: { orderBy: { urutan: 'asc' } } } },
      },
    })
    return NextResponse.json({ produk })
  } catch (err) {
    return tanganiError(err)
  }
}

// DELETE /api/produk/[id] — nonaktifkan (produk sudah dipakai pesanan) atau hapus
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const dipakai =
      (await db.pesananItem.count({ where: { produkId: id } })) +
      (await db.produksi.count({ where: { produkId: id } }))
    if (dipakai > 0) {
      await db.produk.update({ where: { id }, data: { aktif: false } })
      return NextResponse.json({
        ok: true,
        nonaktifkan: true,
        message: 'Produk sudah dipakai, jadi dinonaktifkan saja',
      })
    }
    await db.produk.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return tanganiError(err)
  }
}
