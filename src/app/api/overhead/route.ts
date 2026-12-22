import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  ApiError,
  bacaBody,
  dalamDaftar,
  JENIS_OVERHEAD,
  tanganiError,
  wajibTeks,
} from '../_lib'
import { bebanProduksi, infoTarif, labelBeban, satuanBeban } from '@/lib/overhead'
import type { JenisOverhead } from '@/lib/types'

// GET /api/overhead — tarif gas/listrik/tenaga yang dipakai HPP + riwayat audit
export async function GET() {
  try {
    const [gas, listrik, tenaga] = await Promise.all([
      infoTarif('GAS'),
      infoTarif('LISTRIK'),
      infoTarif('TENAGA'),
    ])
    return NextResponse.json({ gas, listrik, tenaga })
  } catch (err) {
    return tanganiError(err)
  }
}

// POST /api/overhead — tutup periode satu jenis overhead.
// Cara kerja (audit jelas):
//   tarif baru = total pengeluaran sejak periode lalu ditutup
//                dibagi total beban produksi sejak periode yang sama
//   GAS    -> beban = menit-oven-180 (menit oven x suhu/180)
//   LISTRIK-> beban = menit mesin (oven + mixer)
//   TENAGA -> beban = jumlah batch
export async function POST(req: Request) {
  try {
    const body = await bacaBody(req)
    const jenis = wajibTeks(body.jenis, 'Jenis overhead')
    if (!dalamDaftar(jenis, JENIS_OVERHEAD)) {
      throw new ApiError('Jenis harus GAS, LISTRIK, atau TENAGA')
    }

    // Awal periode = periodeSelesai tarif final terakhir untuk jenis ini
    const terakhir = await db.tarifOverhead.findFirst({
      where: { jenis, periodeSelesai: { not: null } },
      orderBy: { periodeSelesai: 'desc' },
    })
    const periodeMulai = terakhir?.periodeSelesai ?? new Date(0)

    const totalBiaya = (
      await db.pengeluaran.aggregate({
        where: { kategori: jenis, tanggal: { gte: periodeMulai } },
        _sum: { jumlah: true },
      })
    )._sum.jumlah ?? 0

    const produksi = await db.produksi.findMany({
      where: { createdAt: { gte: periodeMulai } },
      select: { menitOven180: true, mesinMenit: true, jumlahRencana: true },
    })
    const totalBeban = produksi.reduce((a, p) => a + bebanProduksi(jenis as JenisOverhead, p), 0)

    if (totalBiaya <= 0) {
      throw new ApiError(
        `Belum ada pengeluaran ${jenis} sejak ${periodeMulai.getFullYear() > 2000 ? 'periode lalu' : 'awal'}. Catat dulu di Laporan, lalu tutup periode.`
      )
    }
    if (totalBeban <= 0) {
      throw new ApiError(
        `Belum ada produksi sejak periode lalu, jadi belum ada beban ${labelBeban(jenis as JenisOverhead)} untuk dibagi.`
      )
    }

    const tarif = Math.round((totalBiaya / totalBeban) * 100) / 100

    const tarifBaru = await db.$transaction(async (tx) => {
      // Matikan tarif aktif lama untuk jenis ini
      await tx.tarifOverhead.updateMany({
        where: { jenis, aktif: true },
        data: { aktif: false },
      })
      return tx.tarifOverhead.create({
        data: {
          jenis,
          tarif,
          satuanBeban: satuanBeban[jenis as JenisOverhead],
          periodeMulai,
          periodeSelesai: new Date(),
          totalBiaya,
          totalBeban: Math.round(totalBeban * 100) / 100,
          jumlahProduksi: produksi.length,
          aktif: true,
        },
      })
    })

    return NextResponse.json({ tarif: tarifBaru }, { status: 201 })
  } catch (err) {
    return tanganiError(err)
  }
}
