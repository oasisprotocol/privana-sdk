import { describe, expect, it } from 'bun:test'
import {
  encodeAbiParameters,
  encodeEventTopics,
  parseAbiItem,
  type Address as ViemAddress,
} from 'viem'
import { AccountingApiError, PrivanaClient } from '../src/sdk/client'
import {
  CHAIN_UNREACHABLE_MESSAGE,
  claimDepositWithRetry,
  claimOrRetryLater,
  NOTHING_TO_CLAIM_MESSAGE,
  RATE_LIMITED_MESSAGE,
  RATE_LIMITED_RETRY_MS,
} from '../src/sdk/utils/deposit-claim'
import { bindOnRampFlowSession } from '../src/sdk/hooks/use-on-ramp'
import { clearPendingLock, loadPendingLock, savePendingLock } from '../src/sdk/utils/pending-lock'
import {
  moonPayOnRampAdapter,
  normalizeMoonPayProviderEvent,
} from '../src/sdk/on-ramp/moonpay-adapter'
import {
  assertCreatedOnRampIntent,
  assertOnRampRecordProvider,
  canRetryOnRampVerification,
  getOnRampVerificationKey,
  matchesOnRampTransaction,
  recordOnRampProviderDeposit,
  resolveOnRampProviderEventTarget,
  verifyPendingOnRampsSequentially,
} from '../src/sdk/on-ramp/provider'
import {
  createPendingOnRampReadCoordinator,
  discardInvalidOnRampIntent,
  finalizeCreditedOnRampIntent,
  filterCreditedOnRampRecords,
  forgetUnresolvedOnRampIntent,
  getOnRampCloseRecoveryAction,
  getPendingOnRampsWithRecovery,
  loadCreditedOnRampVerifications,
  loadUnresolvedOnRampIntents,
  MAX_CREDITED_ONRAMP_VERIFICATIONS,
  MAX_UNRESOLVED_ONRAMP_INTENTS,
  MIN_ONRAMP_PENDING_REQUEST_INTERVAL_MS,
  rememberCreditedOnRampVerification,
  rememberUnresolvedOnRampIntent,
  type OnRampRecoveryScope,
} from '../src/sdk/on-ramp/recovery'
import { assertErc20OnRampToken, resolveErc20OnRampTransfer } from '../src/sdk/on-ramp/receipt'
import { settlePendingOnRampLock } from '../src/sdk/on-ramp/settlement'
import type {
  Address,
  Bytes32,
  LockFundsRequest,
  OnRampRecord,
  PendingOnRampsResponse,
} from '../src/sdk/types'

const BASE_URL = 'https://privana.example.com'
const OWNER = '0x000000000000000000000000000000000000dEaD' as Address
const DEPOSIT = '0x1111111111111111111111111111111111111111' as Address
const OTHER = '0x2222222222222222222222222222222222222222' as Address
const TOKEN = '0x3333333333333333333333333333333333333333' as Address
const OTHER_TOKEN = '0x4444444444444444444444444444444444444444' as Address
const TOKEN_ID = `0x${'aa'.repeat(32)}` as Bytes32
const CHAIN_ID = 84532
const TX_HASH = `0x${'11'.repeat(32)}` as `0x${string}`
const TRANSFER_EVENT = parseAbiItem(
  'event Transfer(address indexed from, address indexed to, uint256 value)'
)

function makeRecord(overrides: Partial<OnRampRecord> = {}): OnRampRecord {
  return {
    transaction_id: 'intent-1',
    external_transaction_id: 'intent-1',
    provider: 'moonpay',
    provider_transaction_id: 'provider-1',
    provider_asset_code: 'usdc_base',
    moonpay_transaction_id: 'provider-1',
    status: 'completed',
    wallet_address: DEPOSIT,
    token_id: TOKEN_ID,
    chain_id: CHAIN_ID,
    moonpay_currency_code: 'usdc_base',
    quote_currency_amount: '10',
    on_chain_tx_hash: TX_HASH,
    created_at: 1,
    updated_at: 1,
    ...overrides,
  }
}

function createStorageStub(rejectWrite?: (key: string) => boolean): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => {
      if (rejectWrite?.(key)) throw new Error('Storage write rejected')
      values.set(key, String(value))
    },
  }
}

async function withBrowserStorage(
  run: () => Promise<void>,
  rejectWrite?: (key: string) => boolean
): Promise<void> {
  const globals = globalThis as { window?: unknown }
  const original = globals.window
  globals.window = {
    localStorage: createStorageStub(rejectWrite),
    sessionStorage: createStorageStub(rejectWrite),
  }
  try {
    await run()
  } finally {
    if (original === undefined) delete globals.window
    else globals.window = original
  }
}

function recoveryScope(): OnRampRecoveryScope {
  return { apiUrl: BASE_URL, chainId: CHAIN_ID, userAddress: OWNER }
}

function transferLog({
  token = TOKEN,
  to = DEPOSIT,
  amount,
  logIndex = 0,
}: {
  token?: Address
  to?: Address
  amount: bigint
  logIndex?: number | null
}) {
  return {
    address: token,
    topics: encodeEventTopics({
      abi: [TRANSFER_EVENT],
      eventName: 'Transfer',
      args: { from: OTHER, to },
    }),
    data: encodeAbiParameters([{ type: 'uint256' }], [amount]),
    logIndex,
  }
}

function lockPayload(overrides: Partial<LockFundsRequest> = {}): LockFundsRequest {
  return {
    service_address: OTHER,
    token_id: TOKEN_ID,
    amount: '1000',
    expiry: String(Math.floor(Date.now() / 1000) + 3600),
    nonce: '1',
    signature: '0xsigned',
    ...overrides,
  }
}

describe('on-ramp flow session lifecycle', () => {
  it('invalidates unmounted work without clearing a newer flow session', () => {
    const first = Symbol('first')
    const second = Symbol('second')
    const ref: { current: symbol | null } = { current: first }

    const cleanupFirst = bindOnRampFlowSession(ref, first)
    bindOnRampFlowSession(ref, second)
    cleanupFirst()
    expect(ref.current).toBe(second)

    const cleanupSecond = bindOnRampFlowSession(ref, second)
    cleanupSecond()
    expect(ref.current).toBeNull()

    bindOnRampFlowSession(ref, second)
    expect(ref.current).toBe(second)
  })
})

describe('MoonPay provider adapter', () => {
  it('builds only the MoonPay compatibility field in a provider-neutral intent request', () => {
    expect(
      moonPayOnRampAdapter.buildIntentRequest({
        walletAddress: DEPOSIT,
        tokenId: TOKEN_ID,
        chainId: CHAIN_ID,
        providerAssetCode: 'usdc_base',
      })
    ).toEqual({
      wallet_address: DEPOSIT,
      token_id: TOKEN_ID,
      chain_id: CHAIN_ID,
      moonpay_currency_code: 'usdc_base',
    })
  })

  it('normalizes raw widget events and preserves the echoed signed intent', () => {
    expect(
      normalizeMoonPayProviderEvent('transaction-completed', {
        id: 'moonpay-1',
        externalTransactionId: 'intent-1',
      })
    ).toEqual({
      provider: 'moonpay',
      kind: 'transaction-completed',
      providerTransactionId: 'moonpay-1',
      intentId: 'intent-1',
    })
  })

  it('keeps MoonPay transaction mapping inside the adapter', async () => {
    let captured:
      | {
          transactionId: string
          request: Record<string, unknown>
        }
      | undefined
    const client = {
      updateOnRamp: async (transactionId: string, request: Record<string, unknown>) => {
        captured = { transactionId, request }
        return makeRecord()
      },
    } as unknown as PrivanaClient

    await moonPayOnRampAdapter.registerTransaction?.({
      client,
      intentId: 'intent-1',
      providerTransactionId: 'moonpay-1',
      tokenId: TOKEN_ID,
      chainId: CHAIN_ID,
    })

    expect(captured).toEqual({
      transactionId: 'intent-1',
      request: {
        token_id: TOKEN_ID,
        chain_id: CHAIN_ID,
        moonpay_transaction_id: 'moonpay-1',
      },
    })
  })

  it('keeps the post-credit MoonPay compatibility write inside the adapter', async () => {
    let captured:
      | {
          transactionId: string
          request: Record<string, unknown>
        }
      | undefined
    const client = {
      updateOnRamp: async (transactionId: string, request: Record<string, unknown>) => {
        captured = { transactionId, request }
        return makeRecord()
      },
    } as unknown as PrivanaClient

    await recordOnRampProviderDeposit(moonPayOnRampAdapter, {
      client,
      record: makeRecord(),
      depositTxHash: TX_HASH,
    })

    expect(captured).toEqual({
      transactionId: 'intent-1',
      request: { deposit_tx_hash: TX_HASH },
    })
  })
})

describe('provider event and record policy', () => {
  it('offers manual verification only after delivery and while no row is active', () => {
    const delivered = makeRecord()
    expect(canRetryOnRampVerification(delivered, null)).toBe(true)
    expect(canRetryOnRampVerification(delivered, delivered.transaction_id)).toBe(false)
    expect(canRetryOnRampVerification(makeRecord({ on_chain_tx_hash: undefined }), null)).toBe(
      false
    )
  })

  it('correlates the active checkout and rejects a different adapter', () => {
    const active = resolveOnRampProviderEventTarget('moonpay', 'intent-1', {
      provider: 'moonpay',
      kind: 'transaction-created',
      providerTransactionId: 'provider-1',
      intentId: 'intent-1',
    })
    expect(active).toEqual({ intentId: 'intent-1', isActive: true, isStale: false })

    expect(() =>
      resolveOnRampProviderEventTarget('moonpay', 'intent-1', {
        provider: 'transak',
        kind: 'transaction-created',
        providerTransactionId: 'provider-1',
      })
    ).toThrow('does not match configured adapter')
  })

  it('does not let a stale provider event hijack a newer purchase', () => {
    const target = resolveOnRampProviderEventTarget('moonpay', 'intent-new', {
      provider: 'moonpay',
      kind: 'transaction-completed',
      providerTransactionId: 'provider-old',
      intentId: 'intent-old',
    })
    expect(target).toEqual({ intentId: 'intent-old', isActive: false, isStale: true })
  })

  it('matches normalized and MoonPay compatibility correlation ids', () => {
    const record = makeRecord()
    expect(matchesOnRampTransaction(record, 'intent-1')).toBe(true)
    expect(matchesOnRampTransaction(record, 'provider-1')).toBe(true)
    expect(matchesOnRampTransaction(record, 'missing')).toBe(false)
  })

  it('rejects a newly returned intent that differs from the configured adapter', () => {
    expect(() =>
      assertOnRampRecordProvider(
        makeRecord({ provider: 'transak', provider_asset_code: 'USDC' }),
        'moonpay'
      )
    ).toThrow('does not match configured adapter')
  })

  it('accepts only an exact creation-response authority tuple', () => {
    const expected = {
      walletAddress: DEPOSIT,
      tokenId: TOKEN_ID,
      chainId: CHAIN_ID,
      providerAssetCode: 'usdc_base',
    }
    expect(() => assertCreatedOnRampIntent(makeRecord(), 'moonpay', expected)).not.toThrow()

    const mismatches: Array<[Partial<OnRampRecord>, string]> = [
      [{ provider: 'transak' }, 'provider'],
      [{ provider_asset_code: 'eth' }, 'asset'],
      [{ provider_asset_code: null as unknown as string }, 'asset'],
      [{ token_id: `0x${'bb'.repeat(32)}` as Bytes32 }, 'token'],
      [{ token_id: null }, 'token'],
      [{ chain_id: CHAIN_ID + 1 }, 'chain'],
      [{ chain_id: null }, 'chain'],
      [{ wallet_address: OWNER }, 'wallet'],
      [{ wallet_address: null }, 'wallet'],
    ]
    for (const [override, message] of mismatches) {
      expect(() => assertCreatedOnRampIntent(makeRecord(override), 'moonpay', expected)).toThrow(
        message
      )
    }
  })
})

describe('durable on-ramp recovery', () => {
  it('retains the signed intent and pending lock when the provider closes without an event', async () => {
    await withBrowserStorage(async () => {
      const scope = recoveryScope()
      const payload = lockPayload()
      expect(rememberUnresolvedOnRampIntent(scope, 'intent-1', 100)).toBe(true)
      savePendingLock(OWNER, 'intent-1', payload)

      expect(getOnRampCloseRecoveryAction('intent-1', false)).toBe('refresh-and-retain')
      expect(loadUnresolvedOnRampIntents(scope, 101)).toEqual([
        {
          transactionId: 'intent-1',
          savedAt: 100,
        },
      ])
      expect(loadPendingLock(OWNER, 'intent-1')).toEqual(payload)

      forgetUnresolvedOnRampIntent(scope, 'intent-1', 104)
      expect(loadUnresolvedOnRampIntents(scope, 105)).toEqual([])
    })
  })

  it('retains the newest ten unresolved purchases and deduplicates an updated intent', async () => {
    await withBrowserStorage(async () => {
      const scope = recoveryScope()
      for (let index = 0; index < MAX_UNRESOLVED_ONRAMP_INTENTS + 2; index++) {
        rememberUnresolvedOnRampIntent(scope, `intent-${index}`, index + 1)
      }
      rememberUnresolvedOnRampIntent(scope, 'intent-11', 20)

      const intents = loadUnresolvedOnRampIntents(scope, 21)
      expect(intents).toHaveLength(MAX_UNRESOLVED_ONRAMP_INTENTS)
      expect(intents[0]?.transactionId).toBe('intent-2')
      expect(intents.at(-1)).toMatchObject({ transactionId: 'intent-11', savedAt: 20 })
    })
  })

  it('drops one malformed local entry without losing valid recovery', async () => {
    await withBrowserStorage(async () => {
      const scope = recoveryScope()
      rememberUnresolvedOnRampIntent(scope, 'valid', 100)
      const key = window.localStorage.key(0)
      expect(key).not.toBeNull()
      const stored = JSON.parse(window.localStorage.getItem(key!) ?? '{}') as {
        intents: unknown[]
      }
      stored.intents.push({ transactionId: '', savedAt: 'invalid' })
      window.localStorage.setItem(key!, JSON.stringify(stored))
      window.sessionStorage.setItem(key!, JSON.stringify(stored))

      expect(loadUnresolvedOnRampIntents(scope, 101)).toEqual([
        { transactionId: 'valid', savedAt: 100 },
      ])
    })
  })

  it('isolates one invalid stored intent, removes only it, and reuses the valid probe', async () => {
    const calls: string[][] = []
    const invalid: string[] = []
    const client = {
      getPendingOnRamps: async (ids: readonly string[] = []) => {
        calls.push([...ids])
        if (ids.includes('bad')) throw new AccountingApiError('Bad intent', 400)
        return { pending: [makeRecord()] }
      },
    } as Pick<PrivanaClient, 'getPendingOnRamps'>

    const result = await getPendingOnRampsWithRecovery({
      client,
      intentIds: ['valid', 'bad'],
      onInvalidIntent: (intent) => invalid.push(intent),
    })

    expect(result.pending).toHaveLength(1)
    expect(invalid).toEqual(['bad'])
    expect(calls).toEqual([['valid', 'bad'], ['valid'], ['bad']])
  })

  it('clears a definitively rejected active intent without deleting its recoverable lock', async () => {
    await withBrowserStorage(async () => {
      const scope = recoveryScope()
      const payload = lockPayload()
      rememberUnresolvedOnRampIntent(scope, 'bad', 100)
      savePendingLock(OWNER, 'bad', payload)

      expect(discardInvalidOnRampIntent(scope, 'bad', 'bad')).toEqual({
        activeIntentId: null,
        invalidatedActiveIntent: true,
      })
      expect(loadUnresolvedOnRampIntents(scope, 101)).toEqual([])
      expect(loadPendingLock(OWNER, 'bad')).toEqual(payload)
    })
  })

  it('keeps durable recovery isolated and intact across authenticated scope changes', async () => {
    await withBrowserStorage(async () => {
      const originalScope = recoveryScope()
      const nextScope = { ...originalScope, userAddress: OTHER }
      rememberUnresolvedOnRampIntent(originalScope, 'intent-1', 100)
      savePendingLock(OWNER, 'intent-1', lockPayload())

      expect(loadUnresolvedOnRampIntents(nextScope, 101)).toEqual([])
      expect(loadUnresolvedOnRampIntents(originalScope, 101)).toEqual([
        { transactionId: 'intent-1', savedAt: 100 },
      ])
      expect(loadPendingLock(OWNER, 'intent-1')).toBeDefined()
    })
  })

  it('suppresses an already credited provider row after reload', async () => {
    await withBrowserStorage(async () => {
      const scope = recoveryScope()
      const completed = makeRecord({
        provider: 'transak',
        provider_asset_code: 'usdc',
        moonpay_transaction_id: undefined,
        moonpay_currency_code: undefined,
      })
      expect(getOnRampVerificationKey(completed)).toBe('intent-1')
      expect(
        rememberCreditedOnRampVerification(scope, getOnRampVerificationKey(completed), 100)
      ).toBe(true)

      const reloadedKeys = loadCreditedOnRampVerifications(scope, 101).map(
        (verification) => verification.verificationKey
      )
      const visible = filterCreditedOnRampRecords([completed], reloadedKeys)
      let verificationStarts = 0
      await verifyPendingOnRampsSequentially({
        records: visible,
        shouldStop: () => false,
        wasTriggered: () => false,
        trigger: async () => void verificationStarts++,
        waitForTerminal: async () => undefined,
      })

      expect(visible).toEqual([])
      expect(verificationStarts).toBe(0)
    })
  })

  it('finalizes an unresolved intent only after its credited marker is durable', async () => {
    await withBrowserStorage(async () => {
      const scope = recoveryScope()
      const record = makeRecord({
        provider: 'transak',
        provider_asset_code: 'usdc',
        moonpay_transaction_id: undefined,
        moonpay_currency_code: undefined,
      })
      rememberUnresolvedOnRampIntent(scope, record.transaction_id, 100)

      expect(finalizeCreditedOnRampIntent(scope, record, 101)).toBe(true)
      expect(loadUnresolvedOnRampIntents(scope, 102)).toEqual([])
      expect(loadCreditedOnRampVerifications(scope, 102)).toEqual([
        { verificationKey: getOnRampVerificationKey(record), savedAt: 101 },
      ])
    })
  })

  it('retains the unresolved intent when its credited marker cannot be stored', async () => {
    await withBrowserStorage(
      async () => {
        const scope = recoveryScope()
        const record = makeRecord({
          provider: 'transak',
          provider_asset_code: 'usdc',
          moonpay_transaction_id: undefined,
          moonpay_currency_code: undefined,
        })
        rememberUnresolvedOnRampIntent(scope, record.transaction_id, 100)

        expect(finalizeCreditedOnRampIntent(scope, record, 101)).toBe(false)
        expect(loadCreditedOnRampVerifications(scope, 102)).toEqual([])
        expect(loadUnresolvedOnRampIntents(scope, 102)).toEqual([
          { transactionId: record.transaction_id, savedAt: 100 },
        ])
      },
      (key) => key.startsWith('privana:onramp-credited:')
    )
  })

  it('keeps two signed intents distinct when one provider payout transaction contains both', async () => {
    await withBrowserStorage(async () => {
      const scope = recoveryScope()
      const first = makeRecord({
        transaction_id: 'intent-1',
        external_transaction_id: 'intent-1',
        provider: 'transak',
        provider_transaction_id: 'provider-1',
        provider_asset_code: 'usdc',
        moonpay_transaction_id: undefined,
        moonpay_currency_code: undefined,
        on_chain_tx_hash: TX_HASH,
      })
      const second = makeRecord({
        transaction_id: 'intent-2',
        external_transaction_id: 'intent-2',
        provider: 'transak',
        provider_transaction_id: 'provider-2',
        provider_asset_code: 'usdc',
        moonpay_transaction_id: undefined,
        moonpay_currency_code: undefined,
        on_chain_tx_hash: TX_HASH,
      })

      expect(getOnRampVerificationKey(first)).toBe('intent-1')
      expect(getOnRampVerificationKey(second)).toBe('intent-2')
      expect(rememberCreditedOnRampVerification(scope, getOnRampVerificationKey(first), 100)).toBe(
        true
      )

      const reloadedKeys = loadCreditedOnRampVerifications(scope, 101).map(
        (verification) => verification.verificationKey
      )
      expect(filterCreditedOnRampRecords([first, second], reloadedKeys)).toEqual([second])
    })
  })

  it('discards version-1 payout-hash markers instead of hiding signed intents', async () => {
    await withBrowserStorage(async () => {
      const scope = recoveryScope()
      expect(rememberCreditedOnRampVerification(scope, 'current-intent', 100)).toBe(true)

      const storage = (globalThis.window as unknown as { localStorage: Storage }).localStorage
      const key = storage.key(0)
      expect(key).not.toBeNull()
      storage.setItem(
        key!,
        JSON.stringify({
          version: 1,
          verifications: [{ verificationKey: TX_HASH, savedAt: 100 }],
        })
      )

      expect(loadCreditedOnRampVerifications(scope, 101)).toEqual([])
      expect(storage.getItem(key!)).toBeNull()
    })
  })

  it('bounds credited recovery and keeps it isolated by authenticated scope', async () => {
    await withBrowserStorage(async () => {
      const scope = recoveryScope()
      const otherScope = { ...scope, userAddress: OTHER }
      for (let index = 0; index < MAX_CREDITED_ONRAMP_VERIFICATIONS + 1; index++) {
        rememberCreditedOnRampVerification(scope, `deposit-${index}`, index + 1)
      }

      const credited = loadCreditedOnRampVerifications(scope, MAX_CREDITED_ONRAMP_VERIFICATIONS + 2)
      expect(credited).toHaveLength(MAX_CREDITED_ONRAMP_VERIFICATIONS)
      expect(credited[0]?.verificationKey).toBe('deposit-1')
      expect(loadCreditedOnRampVerifications(otherScope, 2)).toEqual([])
    })
  })

  it('falls back to an unfiltered read when no recovery hints exist', async () => {
    const calls: string[][] = []
    const client = {
      getPendingOnRamps: async (ids: readonly string[] = []) => {
        calls.push([...ids])
        return { pending: [makeRecord()] }
      },
    } as Pick<PrivanaClient, 'getPendingOnRamps'>

    const result = await getPendingOnRampsWithRecovery({
      client,
      intentIds: [],
      onInvalidIntent: () => undefined,
    })

    expect(result.pending).toHaveLength(1)
    expect(calls).toEqual([[]])
  })

  it('removes every invalid recovery hint before retrying the unfiltered read', async () => {
    const calls: string[][] = []
    const invalid: string[] = []
    const client = {
      getPendingOnRamps: async (ids: readonly string[] = []) => {
        calls.push([...ids])
        if (ids.length > 0) throw new AccountingApiError('Bad intent', 400)
        return { pending: [makeRecord()] }
      },
    } as Pick<PrivanaClient, 'getPendingOnRamps'>

    const result = await getPendingOnRampsWithRecovery({
      client,
      intentIds: ['bad-1', 'bad-2'],
      onInvalidIntent: (intent) => invalid.push(intent),
    })

    expect(result.pending).toHaveLength(1)
    expect(invalid).toEqual(['bad-1', 'bad-2'])
    expect(calls).toEqual([['bad-1', 'bad-2'], ['bad-1'], ['bad-2'], []])
  })
})

describe('pending on-ramp request ownership', () => {
  it('coalesces overlapping pollers and enforces the rate-safe request interval', async () => {
    let now = 0
    let reads = 0
    const sleeps: number[] = []
    const readPending = createPendingOnRampReadCoordinator({
      read: async () => ++reads,
      intervalMs: 3_000,
      now: () => now,
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds)
        now += milliseconds
      },
    })

    const first = readPending()
    const overlappingFirst = readPending()
    expect(overlappingFirst).toBe(first)
    await expect(first).resolves.toBe(1)

    const second = readPending()
    const overlappingSecond = readPending()
    expect(overlappingSecond).toBe(second)
    await expect(second).resolves.toBe(2)

    expect(sleeps).toEqual([MIN_ONRAMP_PENDING_REQUEST_INTERVAL_MS])
    expect(reads).toBe(2)
  })
})

describe('pending verification sequencing', () => {
  it('keeps exact recovery provider-neutral across a deployment switch', async () => {
    const started: string[] = []
    await verifyPendingOnRampsSequentially({
      records: [
        makeRecord({
          provider: 'transak',
          provider_asset_code: 'USDC',
          moonpay_transaction_id: undefined,
          moonpay_currency_code: undefined,
        }),
      ],
      shouldStop: () => false,
      wasTriggered: () => false,
      trigger: async (record) => void started.push(`${record.provider}:${record.transaction_id}`),
      waitForTerminal: async () => undefined,
    })
    expect(started).toEqual(['transak:intent-1'])
  })

  it('waits for one purchase to reach a terminal state before starting the next', async () => {
    const started: string[] = []
    let releaseFirst: (() => void) | undefined
    const firstTerminal = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const run = verifyPendingOnRampsSequentially({
      records: [
        makeRecord({ transaction_id: 'intent-1', on_chain_tx_hash: TX_HASH }),
        makeRecord({
          transaction_id: 'intent-2',
          on_chain_tx_hash: `0x${'22'.repeat(32)}`,
        }),
      ],
      shouldStop: () => false,
      wasTriggered: () => false,
      trigger: async (record) => {
        started.push(record.transaction_id)
      },
      waitForTerminal: (key) => (key === TX_HASH ? firstTerminal : Promise.resolve()),
    })

    await Promise.resolve()
    expect(started).toEqual(['intent-1'])
    releaseFirst?.()
    await run
    expect(started).toEqual(['intent-1', 'intent-2'])
  })

  it('skips incomplete rows and continues after a definitive candidate failure', async () => {
    const started: string[] = []
    await verifyPendingOnRampsSequentially({
      records: [
        makeRecord({ transaction_id: 'not-delivered', on_chain_tx_hash: undefined }),
        makeRecord({
          transaction_id: 'provider-amount-missing',
          quote_currency_amount: undefined,
        }),
        makeRecord({ transaction_id: 'rejected' }),
        makeRecord({
          transaction_id: 'next',
          on_chain_tx_hash: `0x${'33'.repeat(32)}`,
        }),
      ],
      shouldStop: () => false,
      wasTriggered: () => false,
      trigger: async (record) => {
        started.push(record.transaction_id)
        if (record.transaction_id === 'rejected') throw new Error('candidate rejected')
      },
      waitForTerminal: async () => undefined,
    })
    expect(started).toEqual(['provider-amount-missing', 'rejected', 'next'])
  })
})

describe('deposit claim retry', () => {
  const OTHER_TOKEN = `0x${'bb'.repeat(32)}` as Bytes32

  it('retries until the claim reports a deposit for the token', async () => {
    const retries: string[] = []
    const sleeps: number[] = []
    let attempt = 0
    const result = await claimDepositWithRetry({
      claim: async () => {
        attempt++
        if (attempt === 1) return []
        if (attempt === 2)
          return [{ status: 'pending', deposit_id: 'other', token_id: OTHER_TOKEN }]
        return [
          { status: 'pending', deposit_id: 'other', token_id: OTHER_TOKEN },
          {
            status: 'pending',
            deposit_id: 'deposit-1',
            token_id: TOKEN_ID.toUpperCase() as Bytes32,
          },
        ]
      },
      tokenId: TOKEN_ID,
      isStale: () => false,
      onRetry: (message) => retries.push(message),
      timeoutMs: 60_000,
      retryIntervalMs: 15_000,
      now: () => 1,
      sleep: async (milliseconds) => void sleeps.push(milliseconds),
    })

    expect(result).toEqual({
      kind: 'claimed',
      deposit: { status: 'pending', deposit_id: 'deposit-1', token_id: TOKEN_ID.toUpperCase() },
    })
    expect(retries).toEqual([NOTHING_TO_CLAIM_MESSAGE, NOTHING_TO_CLAIM_MESSAGE])
    expect(sleeps).toEqual([15_000, 15_000])
  })

  it('takes any deposit when no token is named', async () => {
    const result = await claimDepositWithRetry({
      claim: async () => [{ status: 'pending', deposit_id: 'deposit-1', token_id: OTHER_TOKEN }],
      isStale: () => false,
      onRetry: () => undefined,
      timeoutMs: 60_000,
      retryIntervalMs: 1,
    })
    expect(result).toEqual({
      kind: 'claimed',
      deposit: { status: 'pending', deposit_id: 'deposit-1', token_id: OTHER_TOKEN },
    })
  })

  it('stops before another claim when the deposit becomes stale', async () => {
    let claims = 0
    const result = await claimDepositWithRetry({
      claim: async () => {
        claims++
        return []
      },
      tokenId: TOKEN_ID,
      isStale: () => true,
      onRetry: () => undefined,
      timeoutMs: 60_000,
      retryIntervalMs: 1,
    })

    expect(result).toEqual({ kind: 'stale' })
    expect(claims).toBe(0)
  })

  it('returns a timeout once an empty claim exceeds the deadline', async () => {
    let sleeps = 0
    const result = await claimDepositWithRetry({
      claim: async () => [],
      tokenId: TOKEN_ID,
      isStale: () => false,
      onRetry: () => undefined,
      timeoutMs: 1,
      retryIntervalMs: 1,
      startedAt: 0,
      now: () => 2,
      sleep: async () => {
        sleeps++
      },
    })

    expect(result).toEqual({ kind: 'timeout' })
    expect(sleeps).toBe(0)
  })

  it('waits longer and retries after a rate-limited claim', async () => {
    const retries: string[] = []
    const sleeps: number[] = []
    let attempt = 0
    const result = await claimDepositWithRetry({
      claim: () => {
        attempt++
        if (attempt === 1)
          return claimOrRetryLater(Promise.reject(new AccountingApiError('Too many requests', 429)))
        if (attempt === 2) return claimOrRetryLater(Promise.resolve([]))
        return claimOrRetryLater(
          Promise.resolve([{ status: 'pending', deposit_id: 'deposit-1', token_id: TOKEN_ID }])
        )
      },
      tokenId: TOKEN_ID,
      isStale: () => false,
      onRetry: (message) => retries.push(message),
      timeoutMs: 60_000,
      retryIntervalMs: 5_000,
      now: () => 1,
      sleep: async (milliseconds) => void sleeps.push(milliseconds),
    })

    expect(result).toEqual({
      kind: 'claimed',
      deposit: { status: 'pending', deposit_id: 'deposit-1', token_id: TOKEN_ID },
    })
    expect(retries).toEqual([RATE_LIMITED_MESSAGE, NOTHING_TO_CLAIM_MESSAGE])
    expect(sleeps).toEqual([RATE_LIMITED_RETRY_MS, 5_000])
  })

  it('retries at the normal interval while the chain is unreachable', async () => {
    const retries: string[] = []
    const sleeps: number[] = []
    let attempt = 0
    const result = await claimDepositWithRetry({
      claim: () => {
        attempt++
        return claimOrRetryLater(
          attempt <= 4
            ? Promise.reject(new AccountingApiError('Service unavailable', 503))
            : Promise.resolve([{ status: 'pending', deposit_id: 'deposit-1', token_id: TOKEN_ID }])
        )
      },
      tokenId: TOKEN_ID,
      isStale: () => false,
      onRetry: (message) => retries.push(message),
      timeoutMs: 60_000,
      retryIntervalMs: 5_000,
      now: () => 1,
      sleep: async (milliseconds) => void sleeps.push(milliseconds),
    })

    expect(result).toEqual({
      kind: 'claimed',
      deposit: { status: 'pending', deposit_id: 'deposit-1', token_id: TOKEN_ID },
    })
    expect(retries).toEqual(Array(4).fill(CHAIN_UNREACHABLE_MESSAGE))
    expect(sleeps).toEqual([5_000, 5_000, 5_000, 5_000])
  })

  it('times out when the chain stays unreachable', async () => {
    let time = 0
    const result = await claimDepositWithRetry({
      claim: () =>
        claimOrRetryLater(Promise.reject(new AccountingApiError('Service unavailable', 503))),
      tokenId: TOKEN_ID,
      isStale: () => false,
      onRetry: () => undefined,
      timeoutMs: 12_000,
      retryIntervalMs: 5_000,
      startedAt: 0,
      now: () => time,
      sleep: async (milliseconds) => void (time += milliseconds),
    })

    expect(result).toEqual({ kind: 'timeout' })
    expect(time).toBeGreaterThanOrEqual(12_000)
  })

  it('surfaces other claim errors', async () => {
    const error = new AccountingApiError('Internal error', 500)
    await expect(claimOrRetryLater(Promise.reject(error))).rejects.toBe(error)
  })

  it('surfaces a 429 from outside the claim request, like signing in', async () => {
    const error = new AccountingApiError('Too many requests', 429)
    await expect(
      claimDepositWithRetry({
        claim: async () => {
          throw error
        },
        tokenId: TOKEN_ID,
        isStale: () => false,
        onRetry: () => undefined,
        timeoutMs: 60_000,
        retryIntervalMs: 1,
      })
    ).rejects.toBe(error)
  })

  it('surfaces a failed claim', async () => {
    const error = new AccountingApiError('Bad request', 400, 'Unknown token')
    await expect(
      claimDepositWithRetry({
        claim: async () => {
          throw error
        },
        tokenId: TOKEN_ID,
        isStale: () => false,
        onRetry: () => undefined,
        timeoutMs: 60_000,
        retryIntervalMs: 1,
      })
    ).rejects.toBe(error)
  })
})

describe('on-chain credit authority', () => {
  it('selects one exact matching transfer and preserves its non-zero log index', () => {
    const transfer = resolveErc20OnRampTransfer(
      [
        transferLog({ amount: 100n, to: OTHER, logIndex: 4 }),
        transferLog({ amount: 10n, logIndex: 11 }),
        transferLog({ amount: 100n, token: OTHER_TOKEN, logIndex: 12 }),
      ],
      TOKEN as ViemAddress,
      DEPOSIT as ViemAddress
    )
    expect(transfer).toEqual({ amount: 10n, logIndex: 11 })
  })

  it('fails closed when the receipt has no matching transfer', () => {
    expect(() =>
      resolveErc20OnRampTransfer(
        [transferLog({ amount: 100n, to: OTHER, logIndex: 4 })],
        TOKEN as ViemAddress,
        DEPOSIT as ViemAddress
      )
    ).toThrow('does not contain a matching ERC-20 Transfer')
  })

  it('fails closed when more than one transfer matches the token and deposit address', () => {
    expect(() =>
      resolveErc20OnRampTransfer(
        [transferLog({ amount: 4n, logIndex: 10 }), transferLog({ amount: 6n, logIndex: 11 })],
        TOKEN as ViemAddress,
        DEPOSIT as ViemAddress
      )
    ).toThrow('multiple matching ERC-20 Transfer logs')
  })

  it('fails closed when the exact matching transfer has no valid log index', () => {
    expect(() =>
      resolveErc20OnRampTransfer(
        [transferLog({ amount: 10n, logIndex: null })],
        TOKEN as ViemAddress,
        DEPOSIT as ViemAddress
      )
    ).toThrow('does not have a valid log index')
  })

  it('rejects native assets instead of treating a provider amount as authority', () => {
    expect(() => assertErc20OnRampToken('0x0000000000000000000000000000000000000000')).toThrow(
      'ERC-20 tokens only'
    )
  })
})

describe('on-ramp client wire format', () => {
  it('claims one token, or every token without one', async () => {
    const originalFetch = globalThis.fetch
    const requestBodies: Record<string, unknown>[] = []
    globalThis.fetch = async (_input, init) => {
      requestBodies.push(JSON.parse(String(init?.body)))
      return Response.json([], { status: 200 })
    }
    try {
      const client = new PrivanaClient({ baseUrl: BASE_URL })
      expect(await client.checkDeposit({ token_id: TOKEN_ID })).toEqual([])
      await client.checkDeposit()
      expect(requestBodies).toEqual([{ token_id: TOKEN_ID, version: 0 }, { version: 0 }])
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('sends at most ten repeated externalTransactionId query values', async () => {
    const originalFetch = globalThis.fetch
    let requestUrl = ''
    globalThis.fetch = async (input) => {
      requestUrl = String(input)
      return Response.json({ pending: [] } satisfies PendingOnRampsResponse)
    }
    try {
      const client = new PrivanaClient({ baseUrl: BASE_URL })
      await client.getPendingOnRamps(Array.from({ length: 12 }, (_, index) => `intent ${index}`))
      const url = new URL(requestUrl)
      expect(url.searchParams.getAll('externalTransactionId')).toEqual(
        Array.from({ length: 10 }, (_, index) => `intent ${index}`)
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('omits obsolete fiat fields from create-intent requests', async () => {
    const originalFetch = globalThis.fetch
    let requestBody: Record<string, unknown> | undefined
    globalThis.fetch = async (_input, init) => {
      requestBody = JSON.parse(String(init?.body))
      return Response.json(makeRecord())
    }
    try {
      const client = new PrivanaClient({ baseUrl: BASE_URL })
      await client.createOnRampIntent({
        wallet_address: DEPOSIT,
        token_id: TOKEN_ID,
        chain_id: CHAIN_ID,
        moonpay_currency_code: 'usdc_base',
      })
      expect(requestBody).toEqual({
        wallet_address: DEPOSIT.toLowerCase(),
        token_id: TOKEN_ID,
        chain_id: CHAIN_ID,
        moonpay_currency_code: 'usdc_base',
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('post-credit lock settlement', () => {
  it('replays the persisted signature after reload and clears it after API acceptance', async () => {
    await withBrowserStorage(async () => {
      const payload = lockPayload()
      savePendingLock(OWNER, 'intent-1', payload)
      const calls: LockFundsRequest[] = []
      const client = {
        lockFunds: async (request: LockFundsRequest) => {
          calls.push(request)
          return { status: 'submitted', submission_id: 'submission-1' }
        },
      } as unknown as PrivanaClient

      const result = await settlePendingOnRampLock({
        client,
        userAddress: OWNER,
        transactionId: 'intent-1',
        creditedAmount: 1000n,
      })

      expect(result).toMatchObject({ kind: 'submitted', payload })
      expect(calls).toEqual([payload])
      expect(loadPendingLock(OWNER, 'intent-1')).toBeUndefined()
    })
  })

  it('reports no lock for an ordinary purchase without manufacturing a failure', async () => {
    await withBrowserStorage(async () => {
      clearPendingLock(OWNER, 'intent-1')
      const result = await settlePendingOnRampLock({
        client: { lockFunds: async () => ({ status: 'submitted' }) } as unknown as PrivanaClient,
        userAddress: OWNER,
        transactionId: 'intent-1',
        creditedAmount: 1000n,
      })
      expect(result).toEqual({ kind: 'not-found' })
    })
  })

  it('clears the persisted signature after a failed API attempt settles', async () => {
    await withBrowserStorage(async () => {
      savePendingLock(OWNER, 'intent-1', lockPayload())
      const client = {
        lockFunds: async () => {
          throw new Error('submission rejected')
        },
      } as unknown as PrivanaClient

      await expect(
        settlePendingOnRampLock({
          client,
          userAddress: OWNER,
          transactionId: 'intent-1',
          creditedAmount: 1000n,
        })
      ).rejects.toThrow('submission rejected')
      expect(loadPendingLock(OWNER, 'intent-1')).toBeUndefined()
    })
  })
})
