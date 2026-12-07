'use client'

import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { usePrivanaContext } from '../context/privana-context'
import type { HistoryEntry, HistoryResponse } from '../types'
import { usePrivateReadRequest } from './use-private-read-request'
import { queryKeys } from '../utils/query-keys'

export interface UseHistoryOptions {
  offset?: number
  limit?: number
  enabled?: boolean
  refetchInterval?: number | false
}

export interface UseHistoryResult {
  history: HistoryEntry[]
  total: number
  isLoading: boolean
  isError: boolean
  error: Error | null
  refetch: () => void
}

export function useHistory(options: UseHistoryOptions = {}): UseHistoryResult {
  const { client, pollingInterval } = usePrivanaContext()
  const { executePrivateRead, privateReadAddress, privateReadQueryScope, privateReadReady } =
    usePrivateReadRequest()

  const offset = options.offset ?? -1
  const limit = options.limit ?? 50

  const query = useQuery<HistoryResponse, Error>({
    queryKey: [...queryKeys.history, ...privateReadQueryScope, offset, limit],
    queryFn: async () => {
      if (!privateReadAddress) throw new Error('No authenticated account available')
      return executePrivateRead((readClient) => readClient.getHistory({ offset, limit }))
    },
    enabled: (options.enabled ?? true) && privateReadReady && !!privateReadAddress && !!client,
    refetchInterval: options.refetchInterval ?? pollingInterval,
    placeholderData: keepPreviousData,
    staleTime: 5000,
  })

  return {
    history: query.data?.history ?? [],
    total: query.data?.total ?? 0,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  }
}
