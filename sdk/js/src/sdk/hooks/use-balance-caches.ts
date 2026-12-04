'use client'

import { useCallback } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { queryKeys } from '../utils/query-keys'

const availableBalanceKeys = [queryKeys.balance, queryKeys.batchBalances]
const movedFundsKeys = [
  queryKeys.lockedFunds,
  queryKeys.totalLockedBalance,
  queryKeys.expiredLocks,
  queryKeys.history,
]

export function resetBalanceCaches(queryClient: QueryClient) {
  for (const queryKey of availableBalanceKeys) void queryClient.resetQueries({ queryKey })
  for (const queryKey of movedFundsKeys) void queryClient.invalidateQueries({ queryKey })
}

export function refreshBalanceCaches(queryClient: QueryClient) {
  for (const queryKey of [...availableBalanceKeys, ...movedFundsKeys]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

export function useResetBalanceCaches(): () => void {
  const queryClient = useQueryClient()
  return useCallback(() => resetBalanceCaches(queryClient), [queryClient])
}

export function useRefreshBalanceCaches(): () => void {
  const queryClient = useQueryClient()
  return useCallback(() => refreshBalanceCaches(queryClient), [queryClient])
}
