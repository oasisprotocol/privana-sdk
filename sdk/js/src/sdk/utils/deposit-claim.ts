import { AccountingApiError } from '../client/errors'
import type { Bytes32, DepositCheckResponse } from '../types'

export type DepositClaimResult =
  | { kind: 'claimed'; deposit: DepositCheckResponse }
  | { kind: 'stale' }
  | { kind: 'timeout' }

export const NOTHING_TO_CLAIM_MESSAGE = 'Nothing to claim at the deposit address yet'
export const RATE_LIMITED_MESSAGE = 'Deposit checks are rate limited, retrying'
export const RATE_LIMITED_RETRY_MS = 30_000

export const depositClaimQueryKey = (scope: readonly unknown[], tokenId?: Bytes32) =>
  ['accounting-deposit-claim', ...scope, tokenId] as const

export function claimOrRateLimited(
  claim: Promise<DepositCheckResponse[]>
): Promise<DepositCheckResponse[] | null> {
  return claim.catch((error: unknown) => {
    if (error instanceof AccountingApiError && error.statusCode === 429) return null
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
  claim: () => Promise<DepositCheckResponse[] | null>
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
    const deposits = await claim()
    if (isStale()) return { kind: 'stale' }
    const deposit = deposits && findClaimedDeposit(deposits, tokenId)
    if (deposit) return { kind: 'claimed', deposit }
    onRetry(deposits ? NOTHING_TO_CLAIM_MESSAGE : RATE_LIMITED_MESSAGE)

    if (now() - startedAt > timeoutMs) return { kind: 'timeout' }
    await sleep(deposits ? retryIntervalMs : Math.max(retryIntervalMs, RATE_LIMITED_RETRY_MS))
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
