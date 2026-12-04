import { describe, expect, it } from 'bun:test'
import { QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query'
import { refreshBalanceCaches, resetBalanceCaches } from '../src/sdk/hooks/use-balance-caches'

const SCOPE = ['https://api.test', 23295, '0x00000000000000000000000000000000000000aa'] as const
const TOKEN_ID = `0x${'aa'.repeat(32)}`
const BALANCE_KEY = ['accounting-balance', ...SCOPE, TOKEN_ID]
const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

async function observeRecache(queryKey: QueryKey, recache: (queryClient: QueryClient) => void) {
  const queryClient = new QueryClient()
  let value = 1
  let calls = 0
  const observer = new QueryObserver<number>(queryClient, {
    queryKey,
    queryFn: async () => {
      if (calls++ > 0) await settle(10)
      return value
    },
    staleTime: Infinity,
  })
  const seen: (number | undefined)[] = []
  const unsubscribe = observer.subscribe((result) => seen.push(result.data))
  await settle()
  expect(observer.getCurrentResult().data).toBe(1)
  seen.length = 0

  value = 2
  recache(queryClient)
  await settle(30)
  unsubscribe()
  return { calls, seen }
}

describe('resetBalanceCaches', () => {
  it('blanks a mounted balance and refetches it, never showing the old figure again', async () => {
    const { calls, seen } = await observeRecache(BALANCE_KEY, resetBalanceCaches)
    expect(calls).toBe(2)
    expect(seen).toContain(undefined)
    expect(seen).not.toContain(1)
    expect(seen.at(-1)).toBe(2)
  })

  it('clears a balance whose only reader is disabled, which a refresh leaves as is', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(BALANCE_KEY, 1)
    let calls = 0
    const observer = new QueryObserver(queryClient, {
      queryKey: BALANCE_KEY,
      queryFn: () => ++calls,
      enabled: false,
    })
    const unsubscribe = observer.subscribe(() => undefined)

    refreshBalanceCaches(queryClient)
    await settle(10)
    expect(calls).toBe(0)
    expect(queryClient.getQueryData(BALANCE_KEY)).toBe(1)

    resetBalanceCaches(queryClient)
    await settle(10)
    expect(calls).toBe(0)
    expect(queryClient.getQueryData(BALANCE_KEY)).toBeUndefined()
    unsubscribe()
  })

  for (const queryKey of [
    ['accounting-locked-funds', ...SCOPE, null],
    ['accounting-history', ...SCOPE, -1, 50],
  ]) {
    it(`keeps ${queryKey[0]} on screen while it refreshes`, async () => {
      const { seen } = await observeRecache(queryKey, resetBalanceCaches)
      expect(seen).not.toContain(undefined)
      expect(seen.at(-1)).toBe(2)
    })
  }
})

describe('refreshBalanceCaches', () => {
  for (const queryKey of [
    BALANCE_KEY,
    ['accounting-batch-balances', ...SCOPE, [TOKEN_ID]],
    ['accounting-locked-funds', ...SCOPE, null],
    ['accounting-total-locked-balance', ...SCOPE, TOKEN_ID],
    ['accounting-expired-locks', ...SCOPE],
    ['accounting-history', ...SCOPE, -1, 50],
  ]) {
    it(`keeps ${queryKey[0]} on screen while the new value loads`, async () => {
      const { calls, seen } = await observeRecache(queryKey, refreshBalanceCaches)
      expect(calls).toBe(2)
      expect(seen).not.toContain(undefined)
      expect(seen.at(-1)).toBe(2)
    })
  }
})
