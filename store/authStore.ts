// store/authStore.ts
import { create } from "zustand"
import { persist, createJSONStorage } from "zustand/middleware"
import { jwtDecode, JwtPayload } from "jwt-decode"
import { runAccountCutover } from "@/utils/accountCutover"
import { purgeObsoleteDemoData } from "@/store/obsoleteDemoSession"
import { forgetJoinedHere, rememberSignInNotice } from "@/store/signupState"
import { buildRoleCookie, CLEAR_ROLE_COOKIE } from "@/lib/axios/authRedirect"
import {
    adoptLoginNamedOwner,
    backfillAccountOwner,
    bindAccountLogin,
    claimAccountData,
    forgetAccountData,
} from "@/utils/accountScopedStorage"
import { clearSupplementChat } from "@/utils/supplementChatStorage"

const AUTH_STORAGE_KEY = "auth-storage"

interface FitCoreJwt extends JwtPayload {
    auth: string
    /** The account's UUID. `sub` is the login (email), which a deleted and rejoined account can share. */
    uid?: string
    profileImage?: string | null
    /** Only on tokens the removed demo login made. */
    demo?: boolean
}

interface UserInfo {
    /** JWT `uid`: what device data is kept under. Null when the token has none; nothing is kept as this account then. */
    id: string | null
    /** JWT `sub`: shown to the member, never a key. */
    email: string
    role: string
    profileImage: string | null
}

export interface LogoutOptions {
    /** The account was withdrawn: also drop its in-progress workout and failed-save backup. */
    withdrawn?: boolean
}

interface AuthState {
    token: string | null
    user: UserInfo | null
    isLoading: boolean // 추가: 초기화 여부 체크
    setIsLoading: (loading: boolean) => void
    setToken: (token: string) => void
    logout: (options?: LogoutOptions) => void
    clearToken: () => void
}

class DemoSessionError extends Error {}

/** Throws for an unreadable token and for a demo token: the browser made those itself, no account is behind them. */
function readSession(token: string): FitCoreJwt {
    const decoded = jwtDecode<FitCoreJwt>(token)
    if (decoded.demo) throw new DemoSessionError("demo sessions are no longer accepted")
    return decoded
}

/** Why the stored token was not accepted by `merge`. Null when no token is stored. */
function rejectedStoredSession(): "demo" | "unreadable" | null {
    try {
        const token: unknown = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "null")?.state?.token
        if (!token) return null
        readSession(String(token))
        return "unreadable"
    } catch (error) {
        return error instanceof DemoSessionError ? "demo" : "unreadable"
    }
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function accountIdOf({ uid }: Pick<FitCoreJwt, "uid">): string | null {
    return typeof uid === "string" && UUID.test(uid) ? uid.toLowerCase() : null
}

function sessionUser(decoded: FitCoreJwt): UserInfo {
    return { id: accountIdOf(decoded), email: decoded.sub ?? "", role: decoded.auth, profileImage: decoded.profileImage ?? null }
}

function writeRoleCookie(decoded: FitCoreJwt) {
    if (typeof document === "undefined") return
    document.cookie = buildRoleCookie(decoded.auth ?? "", decoded.exp)
}

function clearRoleCookie() {
    if (typeof document === "undefined") return
    document.cookie = CLEAR_ROLE_COOKIE
}

/**
 * Login side effects on device data.
 * - What is left of the removed demo mode goes (demo-only keys; the shared workout keys only if demo was on).
 * - The in-progress workout and failed-save backup stay for the same account and are cleared when a
 *   different account logs in.
 * - A workout an earlier demo login had set aside returns to its owner (utils/accountScopedStorage).
 * - The supplement chat is cleared on an account switch.
 * "Same account" means the same `uid`. The same address on another `uid` is another account.
 */
export function applyLoginToDeviceData(decoded: Pick<FitCoreJwt, "sub" | "uid">): void {
    purgeObsoleteDemoData()
    const accountId = accountIdOf(decoded)
    bindAccountLogin(decoded.sub, accountId)
    const result = claimAccountData(accountId)
    if (!accountId || result === "switched") clearSupplementChat()
}

/**
 * Account-scoped data removed on withdrawal: workout data, failed-save backup, owner marker, supplement chat.
 * Exported for withdraw handlers that do not go through logout({ withdrawn: true }).
 */
export function clearWithdrawnAccountData(): void {
    forgetAccountData()
    clearSupplementChat()
}

runAccountCutover()

export const useAuthStore = create<AuthState>()(
    persist(
        (set) => ({
            token: null,
            user: null,
            isLoading: true, // 처음엔 true로 설정 (초기화 중)
            setIsLoading: (loading) => set({ isLoading: loading }),
            setToken: (token: string) => {
                const decoded = readSession(token)
                applyLoginToDeviceData(decoded)
                writeRoleCookie(decoded)
                set({ token, user: sessionUser(decoded) })
            },
            // Keeps the in-progress workout and failed-save backup (owned by the account, see
            // utils/accountScopedStorage) so the same account can resume after logging in again.
            logout: (options?: LogoutOptions) => {
                purgeObsoleteDemoData()
                clearSupplementChat()
                if (options?.withdrawn === true) {
                    forgetJoinedHere()
                    forgetAccountData()
                }
                clearRoleCookie()
                set({ token: null, user: null })
            },
            clearToken: () => {
                clearRoleCookie()
                set({ token: null })
            },
        }),
        {
            name: AUTH_STORAGE_KEY,
            storage: createJSONStorage(() => localStorage),
            // 초기화 시점에 isLoading을 true로 유지하기 위해 부분적으로만 저장할 수도 있음
            partialize: (state) => ({ token: state.token, user: state.user }),
            merge: (persisted, current) => {
                const token = (persisted as { token?: string } | null)?.token
                if (!token) return { ...current, token: null, user: null }
                try {
                    return { ...current, token, user: sessionUser(readSession(token)) }
                } catch {
                    return { ...current, token: null, user: null }
                }
            },
            // Re-set the role cookie from the persisted token so /admin (proxy.ts) keeps working
            // after a browser restart dropped the cookie.
            onRehydrateStorage: () => (state) => {
                const wasDemo = purgeObsoleteDemoData()
                if (!state) return
                if (!state.token) {
                    const rejected = rejectedStoredSession()
                    if (wasDemo || rejected === "demo") rememberSignInNotice("demo")
                    // Requests read the token from storage, so a rejected one must not stay there.
                    if (rejected) state.clearToken()
                    return
                }
                try {
                    const decoded = readSession(state.token)
                    // Sessions from before the owner marker existed: tag the device data with this account.
                    const accountId = accountIdOf(decoded)
                    bindAccountLogin(decoded.sub, accountId)
                    adoptLoginNamedOwner(decoded.sub, accountId)
                    backfillAccountOwner(accountId)
                    if (decoded.exp && decoded.exp * 1000 <= Date.now()) return
                    writeRoleCookie(decoded)
                } catch {
                    // invalid token: AuthInitializer/AuthProvider will log out
                }
            },
        }
    )
)
