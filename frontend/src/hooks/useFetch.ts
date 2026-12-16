import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Fetch data for a key (e.g. a patient id). State is only set from the
 * promise callbacks, never synchronously inside the effect, and results are
 * tagged with the request they belong to, so a stale response for a previous
 * key is never shown. `reload()` refetches the current key.
 */
export function useFetch<T>(key: string | null | undefined, fn: () => Promise<T>) {
  const [nonce, setNonce] = useState(0)
  const [result, setResult] = useState<{ req: string; data?: T; error?: string } | null>(null)
  const fnRef = useRef(fn)
  useEffect(() => { fnRef.current = fn })

  const req = key == null ? null : `${key}#${nonce}`

  useEffect(() => {
    if (req == null) return
    let cancelled = false
    fnRef.current().then(
      data => { if (!cancelled) setResult({ req, data }) },
      (e: unknown) => { if (!cancelled) setResult({ req, error: e instanceof Error ? e.message : String(e) }) },
    )
    return () => { cancelled = true }
  }, [req])

  const current = result && result.req === req ? result : null
  const reload = useCallback(() => setNonce(n => n + 1), [])
  return {
    data: (current?.data ?? null) as T | null,
    error: current?.error ?? null,
    loading: req != null && current == null,
    reload,
  }
}
