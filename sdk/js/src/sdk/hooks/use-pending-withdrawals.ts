'use client'

import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useAccount } from 'wagmi'
import { usePrivanaContext } from '../context/privana-context'
import type { WithdrawalInfo, PendingWithdrawalsResponse } from '../types'
import { queryKeys } from '../utils/query-keys'

export interface UsePendingWithdrawalsOptions {
  enabled?: boolean
  refetchInterval?: number | false
}

export interface UsePendingWithdrawalsResult {
  withdrawals: WithdrawalInfo[]
  hasPendingWithdrawals: boolean
  isLoading: boolean
  isError: boolean
  error: Error | null
  refetch: () => void
}

export function usePendingWithdrawals(
  options: UsePendingWithdrawalsOptions = {}
): UsePendingWithdrawalsResult {
  const { address, isConnected } = useAccount()
  const { client, pollingInterval } = usePrivanaContext()

  const query = useQuery<PendingWithdrawalsResponse, Error>({
    queryKey: [...queryKeys.pendingWithdrawals, address],
    queryFn: async (): Promise<PendingWithdrawalsResponse> => {
      if (!address) throw new Error('No wallet connected')
      try {
        return await client.getPendingWithdrawals(address)
      } catch (error: unknown) {
        if (
          error &&
          typeof error === 'object' &&
          'statusCode' in error &&
          error.statusCode === 404
        ) {
          return { user_address: address, pending_withdrawals: [] }
        }
        throw error
      }
    },
    enabled: (options.enabled ?? true) && isConnected && !!address,
    // Poll only while withdrawals are pending or the last fetch failed.
    refetchInterval:
      options.refetchInterval ??
      ((query) =>
        query.state.status === 'error' || query.state.data?.pending_withdrawals.length
          ? pollingInterval
          : false),
    placeholderData: keepPreviousData,
    staleTime: 5000,
    retry: (failureCount, error) => {
      if (error && typeof error === 'object' && 'statusCode' in error && error.statusCode === 404) {
        return false
      }
      return failureCount < 3
    },
  })

  const withdrawals = query.data?.pending_withdrawals ?? []

  return {
    withdrawals,
    hasPendingWithdrawals: withdrawals.length > 0,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  }
}
