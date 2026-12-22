import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { tanganiError } from '../_lib'

// GET /api/mutasi?bahanId=...&limit=... — riwayat pergerakan stok
export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const bahanId = url.searchParams.get('bahanId')
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') ?? 50)))

    const items = await db.mutasiStok.findMany({
      where: bahanId ? { bahanId } : undefined,
      include: { bahan: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    return NextResponse.json({ items })
  } catch (err) {
    return tanganiError(err)
  }
}
