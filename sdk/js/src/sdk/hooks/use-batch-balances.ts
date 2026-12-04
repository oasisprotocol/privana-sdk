'use client'

import { useQuery } from '@tanstack/react-query'
import { usePrivanaContext } from '../context/privana-context'
import type { Bytes32, BatchBalancesResponse, TokenBalance } from '../types'
import { usePrivateReadRequest } from './use-private-read-request'
import { queryKeys } from '../utils/query-keys'

export interface UseBatchBalancesOptions {
  tokenIds: Bytes32[]
  enabled?: boolean
  refetchInterval?: number | false
}

export interface UseBatchBalancesResult {
  balances: TokenBalance[]
  isLoading: boolean
  isError: boolean
  error: Error | null
  refetch: () => void
}

export function useBatchBalances(options: UseBatchBalancesOptions): UseBatchBalancesResult {
  const { client, pollingInterval } = usePrivanaContext()
  const { executePrivateRead, privateReadAddress, privateReadQueryScope, privateReadReady } =
    usePrivateReadRequest()

  const query = useQuery<BatchBalancesResponse, Error>({
    queryKey: [...queryKeys.batchBalances, ...privateReadQueryScope, options.tokenIds],
    queryFn: async () => {
      if (!privateReadAddress) throw new Error('No authenticated account available')
      return executePrivateRead((readClient) =>
        readClient.getBatchBalances({ token_ids: options.tokenIds })
      )
    },
    enabled:
      (options.enabled ?? true) &&
      privateReadReady &&
      !!privateReadAddress &&
      options.tokenIds.length > 0 &&
      !!client,
    refetchInterval: options.refetchInterval ?? pollingInterval,
  })

  return {
    balances: query.data?.balances ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  }
}
