import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  ApiError,
  angkaPositif,
  bacaBody,
  bulatkan,
  tanggalOpsional,
  tanganiError,
  teksOpsional,
  wajibTeks,
} from '../_lib'
import { catatMutasi } from '@/lib/ledger'
import { konversiBawaanUntuk, labelSatuan } from '@/lib/satuan'
import type { SatuanDasar } from '@/lib/types'

// GET /api/belanja — riwayat belanja + item
export async function GET() {
  try {
    const items = await db.belanja.findMany({
      include: { items: { include: { bahan: true } } },
      orderBy: { tanggal: 'desc' },
      take: 50,
    })
    return NextResponse.json({ items })
  } catch (err) {
    return tanganiError(err)
  }
}

// POST /api/belanja — catat belanja bahan
// Tiap item otomatis: stok MASUK + harga per satuan dasar diperbarui (harga terbaru)
// + konversi satuan khusus (PACK/TRUS/BOX) disimpan untuk dipakai lagi.
export async function POST(req: Request) {
  try {
    const body = await bacaBody(req)
    const supplier = teksOpsional(body.supplier)
    const catatan = teksOpsional(body.catatan)
    const notaDataUrl = teksOpsional(body.notaDataUrl)
    const tanggal = tanggalOpsional(body.tanggal, 'Tanggal') ?? new Date()
    const sumber = body.sumber === 'SCAN' ? 'SCAN' : 'MANUAL'

    const rawItems = body.items
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new ApiError('Belanja minimal punya satu item bahan')
    }

    // Validasi semua item dulu
    interface ItemValid {
      bahanId: string
      namaBahan: string
      qtyBeli: number
      satuanBeli: string
      faktor: number
      qtyDasar: number
      hargaTotal: number
      hargaPerDasar: number
    }
    const items: ItemValid[] = []

    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') throw new ApiError('Item belanja tidak valid')
      const r = raw as Record<string, unknown>
      const bahanId = wajibTeks(r.bahanId, 'Bahan')
      const qtyBeli = angkaPositif(r.qtyBeli, 'Jumlah beli')
      const satuanBeli = wajibTeks(r.satuanBeli, 'Satuan beli')
      const hargaTotal = angkaPositif(r.hargaTotal, 'Harga')

      const bahan = await db.bahan.findUnique({
        where: { id: bahanId },
        include: { konversi: true },
      })
      if (!bahan) throw new ApiError('Bahan tidak ditemukan')

      // Faktor: dari konversi bawaan satuan dasar, lalu konversi kustom bahan
      let faktor = konversiBawaanUntuk(bahan.satuanDasar as SatuanDasar, satuanBeli)
      if (faktor === null) {
        faktor = bahan.konversi.find((k) => k.satuan === satuanBeli)?.faktor ?? null
      }
      if (faktor === null) {
        throw new ApiError(
          `Satuan ${labelSatuan(satuanBeli)} untuk ${bahan.nama} belum punya konversi. Isi dulu di tab Stok, kolom konversi.`
        )
      }

      const qtyDasar = bulatkan(qtyBeli * faktor, 3)
      if (qtyDasar <= 0) throw new ApiError(`Jumlah beli untuk ${bahan.nama} tidak valid`)

      items.push({
        bahanId,
        namaBahan: bahan.nama,
        qtyBeli,
        satuanBeli,
        faktor,
        qtyDasar,
        hargaTotal,
        hargaPerDasar: bulatkan(hargaTotal / qtyDasar, 3),
      })
    }

    const total = items.reduce((a, it) => a + it.hargaTotal, 0)

    const belanja = await db.$transaction(async (tx) => {
      const b = await tx.belanja.create({
        data: {
          tanggal,
          supplier,
          catatan,
          notaUrl: notaDataUrl ? notaDataUrl.slice(0, 200) : null,
          sumber,
          total: bulatkan(total),
        },
      })
      for (const it of items) {
        await tx.belanjaItem.create({
          data: { ...it, belanjaId: b.id },
        })
        // Stok masuk + harga per satuan dasar diupdate ke harga beli terbaru
        await catatMutasi(tx, {
          bahanId: it.bahanId,
          tipe: 'MASUK',
          qty: it.qtyDasar,
          keterangan: `Belanja ${it.qtyBeli} ${labelSatuan(it.satuanBeli)}`,
          refType: 'BELANJA',
          refId: b.id,
        })
        await tx.bahan.update({
          where: { id: it.bahanId },
          data: { hargaPerDasar: it.hargaPerDasar },
        })
        // Simpan konversi kustom (PACK/TRUS/dll) agar tidak perlu diisi lagi
        const bahanRow = await tx.bahan.findUnique({ where: { id: it.bahanId } })
        if (bahanRow && !konversiBawaanUntuk(bahanRow.satuanDasar as SatuanDasar, it.satuanBeli)) {
          const ada = await tx.satuanKonversi.findUnique({
            where: { bahanId_satuan: { bahanId: it.bahanId, satuan: it.satuanBeli } },
          })
          if (ada) {
            await tx.satuanKonversi.update({
              where: { id: ada.id },
              data: { faktor: it.faktor },
            })
          } else {
            await tx.satuanKonversi.create({
              data: { bahanId: it.bahanId, satuan: it.satuanBeli, faktor: it.faktor },
            })
          }
        }
      }
      return tx.belanja.findUnique({
        where: { id: b.id },
        include: { items: { include: { bahan: true } } },
      })
    })

    return NextResponse.json({ belanja }, { status: 201 })
  } catch (err) {
    return tanganiError(err)
  }
}
