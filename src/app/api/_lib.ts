// Helper & utilitas bersama untuk route API (hanya dipakai di dalam src/app/api)
import { NextResponse } from 'next/server'

// ---------- Error berstatus ----------

export class ApiError extends Error {
  status: number

  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

export function tanganiError(err: unknown): NextResponse {
  if (err instanceof ApiError) {
    return NextResponse.json({ error: err.message }, { status: err.status })
  }
  console.error('[api]', err)
  return NextResponse.json(
    { error: 'Terjadi kesalahan pada server. Coba lagi sebentar ya.' },
    { status: 500 }
  )
}

// ---------- Baca & validasi body ----------

export async function bacaBody(req: Request): Promise<Record<string, unknown>> {
  const body = (await req.json().catch(() => null)) as unknown
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('Data yang dikirim tidak valid')
  }
  return body as Record<string, unknown>
}

export function wajibTeks(v: unknown, label: string): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s) throw new ApiError(`${label} wajib diisi`)
  return s
}

export function teksOpsional(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : ''
  return s.length > 0 ? s : null
}

export function angka(v: unknown, label: string): number {
  let n: number | null = null
  if (typeof v === 'number' && Number.isFinite(v)) {
    n = v
  } else if (typeof v === 'string' && v.trim() !== '') {
    const parsed = Number(v)
    if (Number.isFinite(parsed)) n = parsed
  }
  if (n === null) throw new ApiError(`${label} harus berupa angka`)
  return n
}

export function angkaMin(v: unknown, label: string, min: number): number {
  const n = angka(v, label)
  if (n < min) throw new ApiError(`${label} tidak boleh kurang dari ${min}`)
  return n
}

export function angkaPositif(v: unknown, label: string): number {
  const n = angka(v, label)
  if (n <= 0) throw new ApiError(`${label} harus lebih dari 0`)
  return n
}

export function tanggalOpsional(v: unknown, label: string): Date | null {
  if (v === undefined || v === null || v === '') return null
  const s = String(v)
  // Tanggal saja (input type=date): patok sebagai tengah hari WIB supaya
  // tanggalnya tidak bergeser karena selisih zona waktu.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T12:00:00+07:00`)
    if (Number.isNaN(d.getTime())) throw new ApiError(`${label} tidak valid`)
    return d
  }
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) throw new ApiError(`${label} tidak valid`)
  return d
}

// ---------- Pembulatan ----------

export function bulatkan(n: number, digit = 2): number {
  const f = Math.pow(10, digit)
  return Math.round(n * f) / f
}

// ---------- Waktu zona Jakarta (WIB = UTC+7) ----------

export function rentangHariJakarta(): { mulai: Date; selesai: Date } {
  const jakartaMs = Date.now() + 7 * 3_600_000
  const d = new Date(jakartaMs)
  const mulai = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 7 * 3_600_000
  const selesai = mulai + 24 * 3_600_000
  return { mulai: new Date(mulai), selesai: new Date(selesai) }
}

export function rentangBulanJakarta(): { mulai: Date; selesai: Date } {
  const jakartaMs = Date.now() + 7 * 3_600_000
  const d = new Date(jakartaMs)
  const mulai = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 7 * 3_600_000
  const selesai = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 7 * 3_600_000
  return { mulai: new Date(mulai), selesai: new Date(selesai) }
}

// ---------- Konstanta valid ----------

export const TIPE_BAHAN = ['BAHAN', 'PREMIX'] as const
export const SATUAN_DASAR = ['GR', 'ML', 'PCS'] as const
export const STATUS_PESANAN = ['MASUK', 'DITERIMA', 'DIPRODUKSI', 'SIAP', 'SELESAI', 'BATAL'] as const
export const METODE_BAYAR = ['TUNAI', 'TRANSFER', 'QRIS'] as const
export const KONDISI_ALAT = ['BAIK', 'PERBAIKAN', 'RUSAK'] as const
export const KATEGORI_PENGELUARAN = ['OPERASIONAL', 'GAS', 'LISTRIK', 'TENAGA'] as const
export const MESIN_STEP = ['OVEN', 'MIXER', ''] as const
export const JENIS_OVERHEAD = ['GAS', 'LISTRIK', 'TENAGA'] as const

// Alur status pesanan: MASUK -> DITERIMA -> DIPRODUKSI -> SIAP -> SELESAI
export const TRANSISI_PESANAN: Record<string, string[]> = {
  MASUK: ['DITERIMA', 'BATAL'],
  DITERIMA: ['DIPRODUKSI', 'BATAL'],
  DIPRODUKSI: ['SIAP'],
  SIAP: ['SELESAI'],
  SELESAI: [],
  BATAL: [],
}

export function dalamDaftar(v: string, daftar: readonly string[]): boolean {
  return daftar.includes(v)
}
