import { describe, expect, it } from 'bun:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { AccountingApiError } from '../src/sdk/client'
import {
  checkDepositsNow,
  followedAfterClaim,
  followedDepositOutcome,
  pauseBackgroundClaim,
} from '../src/sdk/context/background-deposit-claim'
import { depositClaimQueryKey } from '../src/sdk/utils/deposit-claim'
import type { Bytes32, DepositCheckResponse } from '../src/sdk/types'

const SCOPE = ['https://api.test', 23295, '0x00000000000000000000000000000000000000aa'] as const
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function observeClaim(
  queryClient: QueryClient,
  options: {
    enabled?: boolean
    tokenId?: Bytes32
    queryFn?: () => Promise<DepositCheckResponse[]>
  } = {}
) {
  let calls = 0
  const observer = new QueryObserver(queryClient, {
    queryKey: depositClaimQueryKey(SCOPE, options.tokenId),
    queryFn: () => {
      calls++
      return options.queryFn ? options.queryFn() : Promise.resolve([])
    },
    enabled: options.enabled ?? true,
    staleTime: Infinity,
  })
  const unsubscribe = observer.subscribe(() => undefined)
  return { calls: () => calls, unsubscribe }
}

describe('background deposit claim', () => {
  it('follows each newly claimed pending deposit once', () => {
    const followed = ['a']
    expect(
      followedAfterClaim(followed, [
        { status: 'pending', deposit_id: 'a' },
        { status: 'pending', deposit_id: 'b' },
        { status: 'pending', deposit_id: null },
        { status: 'error', deposit_id: 'c' },
      ])
    ).toEqual(['a', 'b'])
    expect(followedAfterClaim(followed, [{ status: 'pending', deposit_id: 'a' }])).toBe(followed)
  })

  it('settles a deposit once it is credited, failed or dropped', () => {
    expect(followedDepositOutcome({ status: 'credited' }, null)).toBe('credited')
    expect(followedDepositOutcome({ status: 'error' }, null)).toBe('dropped')
    expect(followedDepositOutcome(undefined, new AccountingApiError('Not found', 404))).toBe(
      'dropped'
    )
    expect(followedDepositOutcome({ status: 'pending' }, null)).toBeUndefined()
    expect(followedDepositOutcome(undefined, new AccountingApiError('Busy', 503))).toBeUndefined()
  })
})

describe('check deposits now', () => {
  it('reruns the background claim even when its last result is fresh', async () => {
    const queryClient = new QueryClient()
    const background = observeClaim(queryClient)
    const tokenClaim = observeClaim(queryClient, { tokenId: `0x${'aa'.repeat(32)}` as Bytes32 })
    await settle()
    expect([background.calls(), tokenClaim.calls()]).toEqual([1, 1])

    await checkDepositsNow(queryClient, SCOPE)
    expect([background.calls(), tokenClaim.calls()]).toEqual([2, 1])
    background.unsubscribe()
    tokenClaim.unsubscribe()
  })

  it('skips the check while the background claim is paused', async () => {
    const queryClient = new QueryClient()
    const background = observeClaim(queryClient, { enabled: false })

    await checkDepositsNow(queryClient, SCOPE)
    expect(background.calls()).toBe(0)
    background.unsubscribe()
  })

  it('skips the check once a deposit screen pauses the claim, before the query is disabled', async () => {
    const queryClient = new QueryClient()
    const background = observeClaim(queryClient)
    await settle()
    const resume = pauseBackgroundClaim()
    try {
      await checkDepositsNow(queryClient, SCOPE)
      expect(background.calls()).toBe(1)
    } finally {
      resume()
      background.unsubscribe()
    }
  })

  it('joins a claim already in flight', async () => {
    const queryClient = new QueryClient()
    let hold = false
    let finish: (deposits: DepositCheckResponse[]) => void = () => undefined
    const background = observeClaim(queryClient, {
      queryFn: () => (hold ? new Promise((resolve) => (finish = resolve)) : Promise.resolve([])),
    })
    await settle()
    hold = true
    const running = checkDepositsNow(queryClient, SCOPE)
    const check = checkDepositsNow(queryClient, SCOPE)
    await settle()
    finish([])
    await Promise.all([running, check])
    expect(background.calls()).toBe(2)
    background.unsubscribe()
  })
})
