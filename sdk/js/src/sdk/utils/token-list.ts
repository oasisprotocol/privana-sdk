const INITIAL_RETRY_MS = 1_000
const MAX_RETRY_MS = 30_000

/** Loads the token list, retrying with a capped backoff. Resolves to undefined once stale. */
export async function listTokensWithRetry<T>({
  listTokens,
  isStale,
  onError,
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
}: {
  listTokens: () => Promise<T>
  isStale: () => boolean
  onError: (error: unknown) => void
  sleep?: (milliseconds: number) => Promise<void>
}): Promise<T | undefined> {
  let delay = INITIAL_RETRY_MS
  while (!isStale()) {
    try {
      const list = await listTokens()
      return isStale() ? undefined : list
    } catch (error) {
      if (isStale()) return undefined
      onError(error)
    }
    await sleep(delay)
    delay = Math.min(delay * 2, MAX_RETRY_MS)
  }
  return undefined
}
