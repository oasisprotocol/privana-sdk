'use client'

import { useQuery } from '@tanstack/react-query'
import { usePrivanaContext } from '../context/privana-context'
import { queryKeys } from '../utils/query-keys'
import { usePrivateReadRequest } from './use-private-read-request'

/** Active and finished deposits, including those that never reach the vault ledger. */
export function useDeposits({ enabled = true } = {}) {
  const { pollingInterval } = usePrivanaContext()
  const { executePrivateRead, privateReadAddress, privateReadQueryScope, privateReadReady } =
    usePrivateReadRequest()

  return useQuery({
    queryKey: [...queryKeys.history, ...privateReadQueryScope, 'deposits'],
    queryFn: () => executePrivateRead((client) => client.getDeposits()),
    enabled: enabled && privateReadReady && !!privateReadAddress,
    refetchInterval: pollingInterval,
    gcTime: 0,
    staleTime: 5000,
  })
}
