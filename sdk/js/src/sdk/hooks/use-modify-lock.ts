'use client'

import { useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useAccount } from 'wagmi'
import { usePrivanaContext } from '../context/privana-context'
import { signModifyLockMessage } from '../signatures'
import type { TransactionSubmissionResponse } from '../types'
import { useSigningClient } from './use-signing-client'
import { queryKeys } from '../utils/query-keys'

export interface UseModifyLockOptions {
  onSuccess?: (response: TransactionSubmissionResponse) => void
  onError?: (error: Error) => void
}

export interface ModifyLockParams {
  lockId: number
  amount: bigint
  newExpiry: bigint
}

export interface UseModifyLockResult {
  modifyLock: (params: ModifyLockParams) => Promise<TransactionSubmissionResponse | undefined>
  isPending: boolean
  isSuccess: boolean
  error: Error | null
  reset: () => void
}

export function useModifyLock(options: UseModifyLockOptions = {}): UseModifyLockResult {
  const { address } = useAccount()
  const walletClient = useSigningClient()
  const { client, networkConfig } = usePrivanaContext()
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: async (params: ModifyLockParams) => {
      if (!address) {
        throw new Error('Wallet not connected')
      }
      if (!walletClient) {
        throw new Error('Switch your wallet to a supported network')
      }

      const { nonce } = await client.getModifyLockNonce(address)

      const signature = await signModifyLockMessage({
        walletClient,
        chainId: networkConfig.chainId,
        verifyingContract: networkConfig.accountingContract,
        message: {
          lockId: BigInt(params.lockId),
          amount: params.amount,
          newExpiry: params.newExpiry,
          nonce: BigInt(nonce),
        },
      })

      return client.modifyLock({
        lock_id: params.lockId,
        amount: params.amount.toString(),
        new_expiry: params.newExpiry.toString(),
        nonce: String(nonce),
        signature,
      })
    },
    onSuccess: (data) => {
      options.onSuccess?.(data)
      queryClient.invalidateQueries({ queryKey: queryKeys.balance })
      queryClient.invalidateQueries({ queryKey: queryKeys.lockedFunds })
      queryClient.invalidateQueries({ queryKey: queryKeys.totalLockedBalance })
      queryClient.invalidateQueries({ queryKey: queryKeys.history })
    },
    onError: (error) => {
      options.onError?.(error as Error)
    },
  })

  const modifyLock = useCallback(
    async (params: ModifyLockParams) => {
      return mutation.mutateAsync(params)
    },
    [mutation]
  )

  return {
    modifyLock,
    isPending: mutation.isPending,
    isSuccess: mutation.isSuccess,
    error: mutation.error as Error | null,
    reset: mutation.reset,
  }
}
