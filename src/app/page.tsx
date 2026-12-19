'use client'

import { useCallback, useState, useSyncExternalStore } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminView } from '@/components/admin/admin-view'
import { LandingView } from '@/components/landing/landing-view'

type Mode = 'toko' | 'admin'
const KUNCI = 'dapurroti-mode'

// Mode (toko/admin) disimpan di localStorage dan dibaca sebagai "store" eksternal
// supaya aman dari hydration mismatch tanpa setState di effect.
function subscribe(berubah: () => void) {
  window.addEventListener(KUNCI, berubah)
  window.addEventListener('storage', berubah)
  return () => {
    window.removeEventListener(KUNCI, berubah)
    window.removeEventListener('storage', berubah)
  }
}
function ambilMode(): Mode {
  return window.localStorage.getItem(KUNCI) === 'admin' ? 'admin' : 'toko'
}
function modeServer(): Mode {
  return 'toko'
}

export default function Home() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
            staleTime: 5_000,
          },
        },
      })
  )

  const mode = useSyncExternalStore(subscribe, ambilMode, modeServer)
  const setMode = useCallback((m: Mode) => {
    window.localStorage.setItem(KUNCI, m)
    window.dispatchEvent(new Event(KUNCI))
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      {mode === 'toko' ? (
        <LandingView onMasukAdmin={() => setMode('admin')} />
      ) : (
        <AdminView onLihatToko={() => setMode('toko')} />
      )}
    </QueryClientProvider>
  )
}
