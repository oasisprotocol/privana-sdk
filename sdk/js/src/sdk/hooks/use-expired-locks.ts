'use client'

import { useQuery } from '@tanstack/react-query'
import { usePrivanaContext } from '../context/privana-context'
import type { LockInfo, ExpiredLocksResponse } from '../types'
import { usePrivateReadRequest } from './use-private-read-request'
import { queryKeys } from '../utils/query-keys'

export interface UseExpiredLocksOptions {
  enabled?: boolean
  refetchInterval?: number | false
}

export interface UseExpiredLocksResult {
  expiredLocks: LockInfo[]
  hasExpiredLocks: boolean
  isLoading: boolean
  isError: boolean
  error: Error | null
  refetch: () => void
}

export function useExpiredLocks(options: UseExpiredLocksOptions = {}): UseExpiredLocksResult {
  const { client, pollingInterval } = usePrivanaContext()
  const { executePrivateRead, privateReadAddress, privateReadQueryScope, privateReadReady } =
    usePrivateReadRequest()

  const query = useQuery<ExpiredLocksResponse, Error>({
    queryKey: [...queryKeys.expiredLocks, ...privateReadQueryScope],
    queryFn: async () => {
      if (!privateReadAddress) throw new Error('No authenticated account available')
      return executePrivateRead((readClient) => readClient.getExpiredLocks())
    },
    enabled: (options.enabled ?? true) && privateReadReady && !!privateReadAddress && !!client,
    refetchInterval: options.refetchInterval ?? pollingInterval,
  })

  const expiredLocks = query.data?.expired_locks ?? []

  return {
    expiredLocks,
    hasExpiredLocks: expiredLocks.length > 0,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  }
}
