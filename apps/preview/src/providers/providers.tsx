'use client'

import { useState, type ReactNode } from 'react'
import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RainbowKitProvider, darkTheme, lightTheme } from '@rainbow-me/rainbowkit'
import { wagmiConfig } from './wagmi-config'
import {
  PrivanaProvider,
  NETWORK_CONFIG,
  type Network,
  type OnRampConfig,
} from '@oasisprotocol/privana-sdk'
import { ThemeProvider, useTheme } from './theme-provider'
import '@rainbow-me/rainbowkit/styles.css'

interface ProvidersProps {
  children: ReactNode
  network?: Network
}

function RainbowKitWrapper({ children }: { children: ReactNode }) {
  const { theme } = useTheme()

  const rainbowTheme =
    theme === 'dark'
      ? darkTheme({
          accentColor: '#8b5cf6',
          accentColorForeground: 'white',
          borderRadius: 'large',
          fontStack: 'system',
          overlayBlur: 'small',
        })
      : lightTheme({
          accentColor: '#8b5cf6',
          accentColorForeground: 'white',
          borderRadius: 'large',
          fontStack: 'system',
          overlayBlur: 'small',
        })

  return (
    <RainbowKitProvider theme={rainbowTheme} modalSize="compact">
      {children}
    </RainbowKitProvider>
  )
}

export function Providers({ children, network = 'testnet' }: ProvidersProps) {
  const apiUrl = process.env.NEXT_PUBLIC_PRIVANA_API_URL?.trim() || NETWORK_CONFIG[network].apiUrl
  const moonpayApiKey = process.env.NEXT_PUBLIC_MOONPAY_API_KEY?.trim()
  const onRampProvider = process.env.NEXT_PUBLIC_ONRAMP_PROVIDER?.trim()
  const onRampTokenId = process.env.NEXT_PUBLIC_ONRAMP_TOKEN_ID?.trim()
  const onRampAssetCode = process.env.NEXT_PUBLIC_ONRAMP_ASSET_CODE?.trim()
  const hasExplicitOnRampConfig =
    onRampProvider !== undefined || onRampTokenId !== undefined || onRampAssetCode !== undefined
  const onRamp = hasExplicitOnRampConfig
    ? ({
        provider: onRampProvider ?? '',
        tokenId: onRampTokenId ?? '',
        providerAssetCode: onRampAssetCode ?? '',
      } as OnRampConfig)
    : undefined
  const hostedAuthClientId = process.env.NEXT_PUBLIC_PRIVANA_HOSTED_AUTH_CLIENT_ID?.trim()
  const hostedAuthRedirectUri = process.env.NEXT_PUBLIC_PRIVANA_HOSTED_AUTH_REDIRECT_URI?.trim()
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 1000,
            refetchOnWindowFocus: false,
          },
        },
      })
  )

  return (
    <ThemeProvider>
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <RainbowKitWrapper>
            <PrivanaProvider
              networkConfig={{ ...NETWORK_CONFIG[network], apiUrl, moonpayApiKey }}
              onRamp={onRamp}
              // Honoroll staging's service account and USDC (Base Sepolia) on the testnet Accounting contract
              tokens={['0xc719650e9f4b0f27d956638c54518932ef9d15e720a1a2b2850250bcd0816514']}
              serviceAddress="0x2989ef9cFE2278A8c56A390f8fE5E09b6A544C75"
              serviceName="Honoroll Casino Staging"
              serviceIcon={
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-black font-serif text-base font-bold text-orange-400">
                  H
                </div>
              }
              hostedAuth={
                hostedAuthClientId && hostedAuthRedirectUri
                  ? {
                      clientId: hostedAuthClientId,
                      redirectUri: hostedAuthRedirectUri,
                    }
                  : undefined
              }
            >
              {children}
            </PrivanaProvider>
          </RainbowKitWrapper>
        </QueryClientProvider>
      </WagmiProvider>
    </ThemeProvider>
  )
}
