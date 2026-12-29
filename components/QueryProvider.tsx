"use client"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useState } from "react"
import { useLoginKey } from "@/hooks/useLogin"

const createClient = () =>
    new QueryClient({
        defaultOptions: {
            queries: {
                staleTime: 60 * 1000, // 1분 동안 데이터를 신선한 상태로 유지
            },
        },
    })

export default function QueryProvider({ children }: { children: React.ReactNode }) {
    const login = useLoginKey()
    // 전역 상태가 초기화되지 않도록 useState로 관리합니다.
    // One cache per login: the query keys do not name an account, and a switch does not always reload the page.
    const [cache, setCache] = useState(() => ({ login, client: createClient() }))
    if (cache.login !== login) setCache({ login, client: createClient() })

    return <QueryClientProvider client={cache.client}>{children}</QueryClientProvider>
}
