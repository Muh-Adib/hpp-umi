import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  ApiError,
  angkaMin,
  bacaBody,
  bulatkan,
  dalamDaftar,
  MESIN_STEP,
  tanganiError,
  teksOpsional,
  wajibTeks,
} from '../../../_lib'
import { hitungBebanResep } from '@/lib/overhead'
import { formatQty, labelSatuanDasar, teksHargaPerDasar } from '@/lib/satuan'
import type { SatuanDasar } from '@/lib/types'

// PUT /api/produk/[id]/resep — simpan resep produk:
// komposisi bahan (per 1 batch) + langkah-langkah pembuatan.
// Langkah dengan mesin OVEN/MIXER otomatis jadi dasar hitung gas & listrik.
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await bacaBody(req)
    const produk = await db.produk.findUnique({ where: { id } })
    if (!produk) throw new ApiError('Produk tidak ditemukan', 404)

    const porsiStandar = angkaMin(body.porsiStandar, 'Estimasi hasil per batch', 1)
    const catatan = teksOpsional(body.catatan)

    // ---- Validasi komposisi ----
    const rawItems = Array.isArray(body.items) ? body.items : []
    if (rawItems.length === 0) {
      throw new ApiError('Komposisi bahan minimal satu. Contoh: 500 gr Terigu.')
    }
    interface ItemValid {
      bahanId: string
      qtyDasar: number
      catatan: string | null
    }
    const items: ItemValid[] = []
    const idDipakai = new Set<string>()
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') throw new ApiError('Item komposisi tidak valid')
      const r = raw as Record<string, unknown>
      const bahanId = wajibTeks(r.bahanId, 'Bahan komposisi')
      const qtyDasar = angkaMin(r.qtyDasar, 'Jumlah bahan', 0.001)
      if (idDipakai.has(bahanId)) throw new ApiError('Ada bahan yang dimasukkan dua kali')
      idDipakai.add(bahanId)
      items.push({
        bahanId,
        qtyDasar: bulatkan(qtyDasar, 3),
        catatan: teksOpsional(r.catatan),
      })
    }
    const bahanAda = await db.bahan.findMany({
      where: { id: { in: items.map((i) => i.bahanId) } },
    })
    if (bahanAda.length !== idDipakai.size) {
      throw new ApiError('Ada bahan di komposisi yang tidak ditemukan')
    }

    // ---- Validasi langkah ----
    const rawSteps = Array.isArray(body.steps) ? body.steps : []
    interface StepValid {
      urutan: number
      judul: string
      deskripsi: string | null
      menit: number
      mesin: string
      suhu: number | null
    }
    const steps: StepValid[] = []
    let urutan = 1
    for (const raw of rawSteps) {
      if (!raw || typeof raw !== 'object') throw new ApiError('Langkah tidak valid')
      const r = raw as Record<string, unknown>
      // Judul opsional: kalau kosong otomatis diberi nomor, supaya menambah langkah
      // tidak pernah gagal hanya karena judulnya belum ditulis.
      const judulTulis = teksOpsional(r.judul)
      const judul = judulTulis ?? `Langkah ${urutan}`
      const mesin = typeof r.mesin === 'string' && dalamDaftar(r.mesin, MESIN_STEP) ? r.mesin : ''
      const menit = angkaMin(r.menit ?? 0, 'Durasi langkah', 0)
      let suhu: number | null = null
      if (mesin === 'OVEN' && r.suhu !== undefined && r.suhu !== null && r.suhu !== '') {
        suhu = angkaMin(r.suhu, 'Suhu oven', 50)
      }
      steps.push({
        urutan,
        judul,
        deskripsi: teksOpsional(r.deskripsi),
        menit,
        mesin,
        suhu,
      })
      urutan += 1
    }

    const resep = await db.$transaction(async (tx) => {
      await tx.resep.deleteMany({ where: { produkId: id } })
      return tx.resep.create({
        data: {
          produkId: id,
          porsiStandar: bulatkan(porsiStandar, 2),
          catatan,
          items: { create: items },
          steps: { create: steps },
        },
        include: {
          items: { include: { bahan: true } },
          steps: { orderBy: { urutan: 'asc' } },
        },
      })
    })

    // ---- Estimasi biaya per batch (bahan + utilitas pakai tarif saat ini) ----
    const biayaBahan = resep.items.reduce(
      (a, it) => a + it.qtyDasar * it.bahan.hargaPerDasar,
      0
    )
    const beban = hitungBebanResep(resep.steps)

    const { infoTarif, hitungBiayaUtilitas } = await import('@/lib/overhead')
    const [tarifGas, tarifListrik, tarifTenaga] = await Promise.all([
      infoTarif('GAS'),
      infoTarif('LISTRIK'),
      infoTarif('TENAGA'),
    ])
    const util = await hitungBiayaUtilitas({
      menitOven180: beban.menitOven180,
      mesinMenit: beban.mesinMenit,
      jumlahRencana: 1,
    })

    const estimasiPerBatch = biayaBahan + util.biayaGas + util.biayaListrik + util.biayaTenaga
    const estimasiPerUnit = porsiStandar > 0 ? estimasiPerBatch / porsiStandar : 0

    // Teks rincian untuk UI
    const rincian = {
      biayaBahan: Math.round(biayaBahan),
      biayaGas: util.biayaGas,
      biayaListrik: util.biayaListrik,
      biayaTenaga: util.biayaTenaga,
      tarifGas: tarifGas.tarif,
      tarifListrik: tarifListrik.tarif,
      tarifTenaga: tarifTenaga.tarif,
      sumberGas: tarifGas.sumber,
      sumberListrik: tarifListrik.sumber,
      sumberTenaga: tarifTenaga.sumber,
      ovenMenit: beban.ovenMenit,
      suhuRata: beban.suhuRata,
      menitOven180: beban.menitOven180,
      mesinMenit: beban.mesinMenit,
      estimasiPerBatch: Math.round(estimasiPerBatch),
      estimasiPerUnit: Math.round(estimasiPerUnit * 100) / 100,
      teksBahan: resep.items
        .map(
          (it) =>
            `${formatQty(it.qtyDasar, it.bahan.satuanDasar as SatuanDasar)} ${it.bahan.nama} (${teksHargaPerDasar(
              it.bahan.hargaPerDasar,
              it.bahan.satuanDasar as SatuanDasar
            )})`
        )
        .join(', '),
      satuanPorsi: labelSatuanDasar['PCS'],
    }

    return NextResponse.json({ resep, estimasi: rincian })
  } catch (err) {
    return tanganiError(err)
  }
}
