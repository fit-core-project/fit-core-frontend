"use client"

import { useMemo } from "react"
import { useAccess } from "@/app/admin/accounts/_lib/accessSession"
import { decodeSession } from "@/app/trainer/session"
import { useAuthStore } from "@/store/authStore"
import type { OwnerLogin } from "./sandboxSession"

/** The current login, only when the server confirmed it as the owner without the sandbox header. Use inside AccessGate. */
export function useOwnerLogin(): OwnerLogin | null {
    const { access } = useAccess()
    const token = useAuthStore((state) => state.token)
    const login = useMemo(() => {
        const session = decodeSession(token)
        return token && session && !session.demo ? { accountId: session.accountId, token } : null
    }, [token])
    return access.owner ? login : null
}
