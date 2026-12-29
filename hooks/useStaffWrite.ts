import { useCallback, useContext, useRef, useState } from "react"
import { AccessContext } from "@/app/admin/accounts/_lib/accessSession"
import { TrainerAdminError, isAccessFailure, toTrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { SessionChangedError, runForAccount } from "@/app/trainer/session"
import { useSignedIn } from "@/hooks/useLogin"
import { SESSION_CHANGED } from "@/lib/api/staff/staffHttp"

export type Sent<T> = { ok: true; value: T } | { ok: false; error: TrainerAdminError }

/**
 * One write at a time, sent as the account this screen was opened with: requests read the token from localStorage, so a
 * login in another tab would otherwise decide as someone else. Never repeated on its own. Null when one is still on its way.
 * Losing the permission closes the gate around the screen, if there is one.
 */
export function useStaffWrite() {
    const accountId = useSignedIn()?.accountId ?? null
    const lock = useContext(AccessContext)?.lock
    const sending = useRef(false)
    const [busy, setBusy] = useState(false)

    const send = useCallback(
        async <T>(request: () => Promise<T>): Promise<Sent<T> | null> => {
            if (sending.current) return null
            sending.current = true
            setBusy(true)
            try {
                if (accountId === null) throw new TrainerAdminError("unauthenticated")
                return { ok: true, value: await runForAccount(accountId, request) }
            } catch (cause) {
                const error = cause instanceof SessionChangedError ? new TrainerAdminError("forbidden", SESSION_CHANGED) : toTrainerAdminError(cause)
                if (isAccessFailure(error)) lock?.(error)
                return { ok: false, error }
            } finally {
                sending.current = false
                setBusy(false)
            }
        },
        [accountId, lock],
    )

    return { busy, send }
}
