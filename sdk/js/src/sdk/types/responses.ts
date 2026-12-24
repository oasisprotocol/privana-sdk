import type { Address, Bytes32, HexString } from './common'

export interface DepositAddressResponse {
  deposit_address: Address
  chain_type: string
  version: number
  /** Minimum deposit in base units per tokenId; a token not listed has no minimum. */
  min_deposit: Record<string, string>
  finality_depth: Record<string, number>
}

export interface DepositFinalityProgress {
  confirmations: number
  required: number
}

/**
 * KYT verdict of an incoming tx. Only `clean` transfers are swept and credited; `flagged` and
 * `review` ones stay at the deposit address for an emergency withdraw.
 */
export type DepositKytVerdict = 'clean' | 'flagged' | 'review' | 'pending'

/** A source-chain transfer to the deposit address that a sweep claimed. */
export interface DepositIncomingTx {
  tx_hash: string
  from_address: string
  amount: string
  block: number
  /** null before screening, `pending` until KYT decides. Exempt senders are `clean` at once. */
  kyt?: DepositKytVerdict | null
}

export interface DepositCheckResponse {
  status: 'credited' | 'pending' | 'error' | 'none'
  deposit_id?: string | null
  amount?: string | null
  token_id?: Bytes32 | null
  detail?: string | null
  incoming_txes?: DepositIncomingTx[]
  finality?: DepositFinalityProgress | null
}

export interface TransactionSubmissionResponse {
  submission_id: string
  status: string
  detail?: string
}

export interface WithdrawalSubmissionResponse extends TransactionSubmissionResponse {
  index: number | null
}

export interface BalanceResponse {
  user_address: Address
  token_id: Bytes32
  balance: string
  token_symbol: string
  chain_id: string
}

export interface TokenBalance {
  token_id: Bytes32
  balance: string
  token_symbol: string
  chain_id: string
}

export interface BatchBalancesResponse {
  user_address: Address
  balances: TokenBalance[]
}

export type HistoryKind =
  | 'deposit'
  | 'withdraw'
  | 'createLock'
  | 'transferFromLockOut'
  | 'transferFromLockIn'
  | 'transferBalanceOut'
  | 'transferBalanceIn'
  | 'modifyLock'
  | 'unlockLock'
  | 'unknown'

export interface HistoryEntry {
  kind: HistoryKind
  timestamp: number
  token_id?: Bytes32 | null
  amount?: string | null
  counterparty?: Address | null
  deposit_id?: Bytes32 | null
  chain_id?: number | null
}

export interface HistoryResponse {
  history: HistoryEntry[]
  total: number
}

export interface TokenInfoResponse {
  token_id: Bytes32
  token_type: number
  token_type_name: string
  data: string
  chain_id: number
  chain_name: string
  token_address: Address
  symbol: string
  name: string
  decimals: number
}

export interface TokenListResponse {
  tokens: TokenInfoResponse[]
}

export interface LockInfo {
  lock_id: number
  user_address: Address
  service_address: Address
  token_id: Bytes32
  amount: string
  expiry: number
  is_expired: boolean
}

export interface LockedFundsResponse {
  user_address: Address
  service_address?: Address
  locks: LockInfo[]
  total_locked: string
}

export interface ExpiredLocksResponse {
  user_address: Address
  expired_locks: LockInfo[]
}

export interface TotalLockedBalanceResponse {
  user_address: Address
  token_id: Bytes32
  total_locked: string
}

export interface WithdrawalInfo {
  index: number
  user_address: Address
  to_address: Address
  amount: string
  block_number: number
  token_id: Bytes32
  resolved: boolean
  tx_identifier: string
}

export interface PendingWithdrawalsResponse {
  user_address: Address
  pending_withdrawals: WithdrawalInfo[]
}

export type WithdrawalInfoResponse = WithdrawalInfo

export interface TransferNonceResponse {
  user_address: Address
  nonce: string
}

export interface WithdrawalNonceResponse {
  user_address: Address
  nonce: string
}

export interface LockNonceResponse {
  user_address: Address
  nonce: string
}

export interface ModifyLockNonceResponse {
  user_address: Address
  nonce: string
}

export interface TransferLockedNonceResponse {
  service_address: Address
  nonce: string
}

export interface SiweDomainResponse {
  domains: string[]
}

export interface SiweNonceResponse {
  address: Address
  nonce: string
  expires_in: number
}

export interface SiweLoginResponse {
  siwe_token: HexString
  jwt_access_token: string
  jwt_refresh_token: string
  address: Address
  jwt_expires_in: number
  jwt_refresh_expires_in: number
}

export interface HostedAuthTokenExchangeResponse {
  access_token: string
  id_token: string
  refresh_token: string
  token_type: string
  expires_in: number
  refresh_expires_in: number
  address: Address
}

export interface JwtRefreshResponse {
  token: string
  refresh_token: string
  expires_in: number
  refresh_expires_in: number
}

export interface JwtLogoutResponse {
  message: string
  revoked_tokens: number
}
