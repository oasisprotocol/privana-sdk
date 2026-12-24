import { describe, expect, it } from 'bun:test'
import { AccountingApiError, NetworkError } from '../src/sdk/client'
import { listTokensWithRetry } from '../src/sdk/utils/token-list'

const LIST = { tokens: [] }

describe('listTokensWithRetry', () => {
  it('retries any failure until the list loads', async () => {
    const failures = [new AccountingApiError('Unavailable', 503), new NetworkError('Offline')]
    const pending = [...failures]
    const reported: unknown[] = []
    const result = await listTokensWithRetry({
      listTokens: async () => {
        const failure = pending.shift()
        if (failure) throw failure
        return LIST
      },
      isStale: () => false,
      onError: (error) => reported.push(error),
      sleep: async () => undefined,
    })

    expect(result).toBe(LIST)
    expect(reported).toEqual(failures)
  })

  it('backs off up to 30 seconds', async () => {
    const sleeps: number[] = []
    await listTokensWithRetry({
      listTokens: async () => {
        if (sleeps.length < 7) throw new AccountingApiError('Unavailable', 503)
        return LIST
      },
      isStale: () => false,
      onError: () => undefined,
      sleep: async (milliseconds) => void sleeps.push(milliseconds),
    })

    expect(sleeps).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000])
  })

  it('stops without another request once stale', async () => {
    let stale = false
    let requests = 0
    const result = await listTokensWithRetry({
      listTokens: async () => {
        requests++
        throw new AccountingApiError('Unavailable', 503)
      },
      isStale: () => stale,
      onError: () => undefined,
      sleep: async () => void (stale = true),
    })

    expect(result).toBeUndefined()
    expect(requests).toBe(1)
  })

  it('drops a result or failure that arrives once stale', async () => {
    for (const settle of [async () => LIST, () => Promise.reject(new NetworkError('Offline'))]) {
      let stale = false
      const reported: unknown[] = []
      const result = await listTokensWithRetry({
        listTokens: () => {
          stale = true
          return settle()
        },
        isStale: () => stale,
        onError: (error) => reported.push(error),
        sleep: async () => undefined,
      })

      expect(result).toBeUndefined()
      expect(reported).toEqual([])
    }
  })
})
