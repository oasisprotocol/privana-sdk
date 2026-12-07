'use client'

import { useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useAccount } from 'wagmi'
import { usePrivanaContext } from '../context/privana-context'
import type { TransactionSubmissionResponse } from '../types'
import { queryKeys } from '../utils/query-keys'

export interface UseUnlockFundsOptions {
  onSuccess?: (response: TransactionSubmissionResponse) => void
  onError?: (error: Error) => void
}

export interface UnlockFundsParams {
  lockId: number
}

export interface UseUnlockFundsResult {
  unlockFunds: (params: UnlockFundsParams) => Promise<TransactionSubmissionResponse | undefined>
  unlockAllExpired: () => Promise<TransactionSubmissionResponse | undefined>
  isPending: boolean
  isSuccess: boolean
  error: Error | null
  reset: () => void
}

export function useUnlockFunds(options: UseUnlockFundsOptions = {}): UseUnlockFundsResult {
  const { address } = useAccount()
  const { client } = usePrivanaContext()
  const queryClient = useQueryClient()

  const unlockMutation = useMutation({
    mutationFn: async (params: UnlockFundsParams) => {
      if (!address) {
        throw new Error('Wallet not connected')
      }

      return client.unlockFunds({
        user_address: address,
        lock_id: params.lockId,
      })
    },
    onSuccess: (data) => {
      options.onSuccess?.(data)
      queryClient.invalidateQueries({ queryKey: queryKeys.balance })
      queryClient.invalidateQueries({ queryKey: queryKeys.lockedFunds })
      queryClient.invalidateQueries({ queryKey: queryKeys.totalLockedBalance })
      queryClient.invalidateQueries({ queryKey: queryKeys.expiredLocks })
      queryClient.invalidateQueries({ queryKey: queryKeys.history })
    },
    onError: (error) => {
      options.onError?.(error as Error)
    },
  })

  const unlockAllMutation = useMutation({
    mutationFn: async () => {
      if (!address) {
        throw new Error('Wallet not connected')
      }

      return client.unlockAllExpired({
        user_address: address,
      })
    },
    onSuccess: (data) => {
      options.onSuccess?.(data)
      queryClient.invalidateQueries({ queryKey: queryKeys.balance })
      queryClient.invalidateQueries({ queryKey: queryKeys.lockedFunds })
      queryClient.invalidateQueries({ queryKey: queryKeys.totalLockedBalance })
      queryClient.invalidateQueries({ queryKey: queryKeys.expiredLocks })
      queryClient.invalidateQueries({ queryKey: queryKeys.history })
    },
    onError: (error) => {
      options.onError?.(error as Error)
    },
  })

  const unlockFunds = useCallback(
    async (params: UnlockFundsParams) => {
      return unlockMutation.mutateAsync(params)
    },
    [unlockMutation]
  )

  const unlockAllExpired = useCallback(async () => {
    return unlockAllMutation.mutateAsync()
  }, [unlockAllMutation])

  const reset = useCallback(() => {
    unlockMutation.reset()
    unlockAllMutation.reset()
  }, [unlockMutation, unlockAllMutation])

  return {
    unlockFunds,
    unlockAllExpired,
    isPending: unlockMutation.isPending || unlockAllMutation.isPending,
    isSuccess: unlockMutation.isSuccess || unlockAllMutation.isSuccess,
    error: (unlockMutation.error || unlockAllMutation.error) as Error | null,
    reset,
  }
}
