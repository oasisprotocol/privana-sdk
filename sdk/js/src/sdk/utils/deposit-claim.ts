import { AccountingApiError } from '../client/errors'
import type { Bytes32, DepositCheckResponse } from '../types'

export type DepositClaimResult =
  | { kind: 'claimed'; deposit: DepositCheckResponse }
  | { kind: 'stale' }
  | { kind: 'timeout' }

export const NOTHING_TO_CLAIM_MESSAGE = 'Nothing to claim at the deposit address yet'
export const RATE_LIMITED_MESSAGE = 'Deposit checks are rate limited, retrying'
export const CHAIN_UNREACHABLE_MESSAGE = 'Chain temporarily unreachable, retrying'
export const RATE_LIMITED_RETRY_MS = 30_000

/** The claim couldn't be made now and should be repeated, no sooner than `minDelayMs`. */
export interface ClaimRetry {
  message: string
  minDelayMs: number
}

export const depositClaimQueryKey = (scope: readonly unknown[], tokenId?: Bytes32) =>
  ['accounting-deposit-claim', ...scope, tokenId] as const

export function claimOrRetryLater(
  claim: Promise<DepositCheckResponse[]>
): Promise<DepositCheckResponse[] | ClaimRetry> {
  return claim.catch((error: unknown) => {
    const status = error instanceof AccountingApiError ? error.statusCode : undefined
    if (status === 429) return { message: RATE_LIMITED_MESSAGE, minDelayMs: RATE_LIMITED_RETRY_MS }
    if (status === 503) return { message: CHAIN_UNREACHABLE_MESSAGE, minDelayMs: 0 }
    throw error
  })
}

export async function claimDepositWithRetry({
  claim,
  tokenId,
  isStale,
  onRetry,
  timeoutMs,
  retryIntervalMs,
  startedAt = Date.now(),
  now = Date.now,
  sleep = defaultSleep,
}: {
  claim: () => Promise<DepositCheckResponse[] | ClaimRetry>
  tokenId?: Bytes32
  isStale: () => boolean
  onRetry: (message: string) => void
  timeoutMs: number
  retryIntervalMs: number
  startedAt?: number
  now?: () => number
  sleep?: (milliseconds: number) => Promise<void>
}): Promise<DepositClaimResult> {
  while (true) {
    if (isStale()) return { kind: 'stale' }
    const result = await claim()
    if (isStale()) return { kind: 'stale' }
    const deposit = Array.isArray(result) ? findClaimedDeposit(result, tokenId) : undefined
    if (deposit) return { kind: 'claimed', deposit }
    const retry = Array.isArray(result)
      ? { message: NOTHING_TO_CLAIM_MESSAGE, minDelayMs: 0 }
      : result
    onRetry(retry.message)

    if (now() - startedAt > timeoutMs) return { kind: 'timeout' }
    await sleep(Math.max(retryIntervalMs, retry.minDelayMs))
  }
}

export function findClaimedDeposit(
  deposits: DepositCheckResponse[],
  tokenId?: Bytes32
): DepositCheckResponse | undefined {
  return deposits.find((d) => !tokenId || d.token_id?.toLowerCase() === tokenId.toLowerCase())
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}
