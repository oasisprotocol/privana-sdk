import { describe, expect, test } from 'bun:test'
import { balanceVariant, lockedAmountWei } from '../src/components/privana/wallet-modal'
import type { LockInfo } from '../src/sdk/types'

const USDC = `0x${'ab'.repeat(32)}` as const
const WETH = `0x${'cd'.repeat(32)}` as const

let nextLockId = 1
const lock = (overrides: Partial<LockInfo>): LockInfo => ({
  lock_id: nextLockId++,
  user_address: '0x00000000000000000000000000000000000000aa',
  service_address: '0x00000000000000000000000000000000000000bb',
  token_id: USDC,
  amount: '0',
  expiry: 2_000_000_000,
  is_expired: false,
  ...overrides,
})

describe('lockedAmountWei', () => {
  test('sums the locks of the display token and leaves other tokens out', () => {
    const locks = [
      lock({ amount: '5000000' }),
      lock({ token_id: WETH, amount: '1000000000000000000' }),
      lock({ amount: '3780000' }),
    ]
    expect(lockedAmountWei(locks, USDC)).toBe(8_780_000n)
  })

  test('counts expired locks, which stay out of Available until claimed', () => {
    const locks = [lock({ amount: '2000000' }), lock({ amount: '1000000', is_expired: true })]
    expect(lockedAmountWei(locks, USDC)).toBe(3_000_000n)
  })

  test('matches token ids whatever their hex case', () => {
    expect(lockedAmountWei([lock({ amount: '7' })], `0x${'AB'.repeat(32)}`)).toBe(7n)
  })

  test('is 0 with no locks or no display token', () => {
    expect(lockedAmountWei([], USDC)).toBe(0n)
    expect(lockedAmountWei([lock({ amount: '7' })], undefined)).toBe(0n)
  })
})

describe('balanceVariant', () => {
  test('picks the idle layout when nothing is locked', () => {
    expect(balanceVariant(5_000_000n, 0n)).toBe('idle')
    expect(balanceVariant(0n, 0n)).toBe('idle')
  })

  test('picks the fully locked layout, with no amount input, when Available is 0', () => {
    expect(balanceVariant(0n, 3_000_000n)).toBe('fully-locked')
  })

  test('picks the mixed layout when funds are both available and locked', () => {
    expect(balanceVariant(5_000_000n, 3_000_000n)).toBe('mixed')
  })
})
