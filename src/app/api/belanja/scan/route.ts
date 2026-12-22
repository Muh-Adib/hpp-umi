import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, bacaBody, tanganiError } from '../../_lib'
import type { ScanNotaItem } from '@/lib/types'

// POST /api/belanja/scan — baca foto nota belanja pakai model vision (OCR),
// lalu cocokkan tiap baris dengan daftar bahan yang sudah ada (autocomplete).
export async function POST(req: Request) {
  try {
    const body = await bacaBody(req)
    const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : ''
    if (!imageDataUrl.startsWith('data:image/')) {
      throw new ApiError('Foto nota belum ada. Pilih dulu foto nota, lalu tekan Baca Nota.')
    }
    if (imageDataUrl.length > 8_000_000) {
      throw new ApiError('Foto terlalu besar. Coba foto yang lebih kecil/clear.')
    }

    // Daftar bahan yang sudah ada supaya model bisa mencocokkan nama
    const daftarBahan = await db.bahan.findMany({
      where: { aktif: true },
      select: { id: true, nama: true },
      orderBy: { nama: 'asc' },
    })

    const { default: ZAI } = await import('z-ai-web-dev-sdk')
    const zai = await ZAI.create()

    const prompt = `Kamu asisten pencatat belanja toko roti. Foto ini adalah nota/struk pembelian bahan.
Tugas: ekstrak SEMUA baris barang yang dibeli.

Aturan output — jawab HANYA JSON valid tanpa teks lain:
{
  "pemasok": "nama toko dari nota (atau null)",
  "tanggal": "YYYY-MM-DD kalau ada di nota (atau null)",
  "items": [
    { "nama": "nama barang di nota",
      "qty": angka jumlah yang dibeli,
      "satuan": "satuan singkat seperti KG, GR, L, ML, PCS, PACK, TRUS (huruf besar)",
      "hargaTotal": total harga baris ini dalam rupiah (angka),
      "bahanId": "id bahan dari DAFTAR BAHAN TOKO jika nama baris cocok dengan salah satu bahan, atau null jika tidak ada yang cocok" }
  ]
}
Catatan penting:
- Satuan di nota sering ditulis "kg", "Kg", "gr", "l", "pcs" — ubah jadi huruf besar.
- Kalau di nota ada tulisan seperti "5 kg x 2" atau kemasan berisi banyak, qty = total yang dibeli.
- hargaTotal = harga baris penuh, bukan harga per satuan.
- DAFTAR BAHAN TOKO: ${JSON.stringify(daftarBahan.map((b) => ({ id: b.id, nama: b.nama })))}
- Kalau barangnya jelas bukan bahan roti (misal "voucher", "pulsa"), abaikan baris itu.`

    const completion = await zai.chat.completions.createVision({
      model: 'glm-4.5v',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: imageDataUrl } },
          ],
        },
      ],
      thinking: { type: 'disabled' },
    })

    const teks = completion.choices[0]?.message?.content ?? ''
    const json = ekstrakJson(teks)
    if (!json || !Array.isArray(json.items)) {
      throw new ApiError(
        'Nota tidak bisa dibaca. Pastikan foto jelas, terang, dan teksnya terbaca — atau isi manual saja.'
      )
    }

    const items: ScanNotaItem[] = []
    for (const raw of json.items) {
      const nama = typeof raw?.nama === 'string' ? raw.nama.trim() : ''
      if (!nama) continue
      const qty = Number(raw?.qty)
      const hargaTotal = Number(raw?.hargaTotal)
      const satuan = typeof raw?.satuan === 'string' ? raw.satuan.toUpperCase().trim() : 'PCS'
      const bahanId =
        typeof raw?.bahanId === 'string' &&
        daftarBahan.some((b) => b.id === raw.bahanId)
          ? raw.bahanId
          : null
      items.push({
        nama,
        qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
        satuan,
        hargaTotal: Number.isFinite(hargaTotal) && hargaTotal > 0 ? Math.round(hargaTotal) : 0,
        bahanId,
        cocok: bahanId !== null,
      })
    }

    return NextResponse.json({
      pemasok: typeof json.pemasok === 'string' ? json.pemasok : undefined,
      tanggal: typeof json.tanggal === 'string' ? json.tanggal : undefined,
      items,
      mentah: teks,
    })
  } catch (err) {
    if (err instanceof ApiError) return tanganiError(err)
    console.error('[scan-nota]', err)
    return NextResponse.json(
      { error: 'Gagal membaca nota. Coba foto yang lebih jelas atau isi manual.' },
      { status: 502 }
    )
  }
}

// VLM kadang menulis ```json ... ``` — ambil bagian JSON-nya saja
function ekstrakJson(teks: string): Record<string, unknown> | null {
  const bersih = teks.replace(/```json|```/g, '').trim()
  const mulai = bersih.indexOf('{')
  const selesai = bersih.lastIndexOf('}')
  if (mulai === -1 || selesai <= mulai) return null
  try {
    return JSON.parse(bersih.slice(mulai, selesai + 1)) as Record<string, unknown>
  } catch {
    return null
  }
}
