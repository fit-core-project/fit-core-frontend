// store/authStore.ts
import { create } from "zustand"
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware"
import { jwtDecode, JwtPayload } from "jwt-decode"
import { runAccountCutover } from "@/utils/accountCutover"
import { purgeObsoleteDemoData } from "@/store/obsoleteDemoSession"
import { forgetJoinedHere, rememberSignInNotice } from "@/store/signupState"
import { buildRoleCookie, CLEAR_ROLE_COOKIE } from "@/lib/axios/authRedirect"
import { activePersona, endPersona, getPersonaPage, isPersonaPage, leavePersona, subscribePersona } from "@/lib/persona/page"
import { requestLogout } from "@/lib/session/sessionApi"
import { AUTH_STORAGE_KEY, isSameAccount, readStoredLogin, serverNow } from "@/lib/session/token"
import {
    adoptLoginNamedOwner,
    backfillAccountOwner,
    bindAccountLogin,
    claimAccountData,
    forgetAccountData,
} from "@/utils/accountScopedStorage"
import { clearSupplementChat } from "@/utils/supplementChatStorage"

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
    /**
     * The server ended this login, nobody signed out. A cookie it no longer accepts is left alone then: another tab may
     * have just signed in and replaced it.
     */
    expired?: boolean
}

interface AuthState {
    token: string | null
    user: UserInfo | null
    /**
     * This login came with a refresh cookie, so an expired token can be replaced (lib/session/renewal). False for every
     * login from before that, which ends when its token does.
     */
    renewable: boolean
    /** Goes up with every sign-in on this page, never with a renewed token. In memory only. */
    loginId: number
    isLoading: boolean // 추가: 초기화 여부 체크
    setIsLoading: (loading: boolean) => void
    /** A sign-in. A renewed token of the login in use goes to `continueLogin`. */
    setToken: (token: string, options?: { renewable?: boolean }) => void
    /** The login in use with a newer token, or one that can no longer be renewed. False for another account: nothing changes. */
    continueLogin: (token: string, renewable: boolean) => boolean
    /**
     * Also ends the session on the server and its refresh cookie. When another account has signed in in another tab, those
     * are theirs, and only the login of this tab ends. The same goes for `clearToken`.
     * In the page of a test role both only close the role: the session, the cookies and the saved login are its owner's.
     */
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
    document.cookie = buildRoleCookie(decoded.auth ?? "", decoded.exp, serverNow())
}

function clearRoleCookie() {
    if (typeof document === "undefined") return
    document.cookie = CLEAR_ROLE_COOKIE
}

/** The same object while nothing in it changed, because caches and effects belong to it. */
function keepUser(previous: UserInfo | null, next: UserInfo): UserInfo {
    const unchanged = previous !== null && (Object.keys(next) as (keyof UserInfo)[]).every((key) => previous[key] === next[key])
    return unchanged ? previous : next
}

/**
 * Another tab has signed in as someone else, and this one, which shows `shown`, has not heard of it yet. The saved login,
 * the cookies and the workout data on this device are theirs by now.
 */
function isReplacedByAnotherAccount(shown: string | null): boolean {
    const { token } = readStoredLogin()
    if (!token || token === shown || isSameAccount(token, shown)) return false
    try {
        readSession(token)
        return true
    } catch {
        // A token this app does not accept is nobody's login, and it has to go.
        return false
    }
}

let keepsSavedLogin = false

/** `end` changes the login of this tab. With `keep` the saved one, which all tabs share, stays as it is. */
function endLogin(keep: boolean, end: () => void): void {
    keepsSavedLogin = keep
    try {
        end()
    } finally {
        keepsSavedLogin = false
    }
}

/**
 * Writes only what this tab changed. Zustand saves the whole login on every update, `isLoading` included, and a tab that
 * has not heard of a renewal or a logout yet would put its old token back for all tabs.
 */
function savedByChange(storage: Storage): StateStorage {
    let known: string | null = null
    return {
        getItem: (name) => (known = storage.getItem(name)),
        setItem: (name, value) => {
            // An emptied storage has nothing newer to protect.
            if (value === known && storage.getItem(name) !== null) return
            if (!keepsSavedLogin) storage.setItem(name, value)
            known = value
        },
        removeItem: (name) => storage.removeItem(name),
    }
}

/**
 * What the store of a test role's page is saved in: nothing. It is read from the role this tab has open, and whatever the
 * store writes goes nowhere, because the saved login is the owner's.
 */
const roleLogin: StateStorage = {
    getItem: () => {
        const token = activePersona()?.token ?? null
        return JSON.stringify({ state: { token, renewable: token !== null }, version: 0 })
    },
    setItem: () => {},
    removeItem: () => {},
}

/** The account itself comes from the token. An app role in it would open the old admin menu, and a picture is never the role's. */
function roleUser(decoded: FitCoreJwt): UserInfo {
    const { id, email } = sessionUser(decoded)
    return { id, email: email || (id ?? ""), role: "", profileImage: null }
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

// A role opens only from an owner page, which has done this.
if (!isPersonaPage()) runAccountCutover()

export const useAuthStore = create<AuthState>()(
    persist(
        (set, get) => ({
            token: null,
            user: null,
            renewable: false,
            loginId: 0,
            isLoading: true, // 처음엔 true로 설정 (초기화 중)
            setIsLoading: (loading) => set({ isLoading: loading }),
            setToken: (token, { renewable = false } = {}) => {
                if (isPersonaPage()) throw new Error("nobody signs in on the page of a test role")
                const decoded = readSession(token)
                // A login without a cookie of its own must not leave the last one's behind.
                if (!renewable && get().renewable) requestLogout()
                applyLoginToDeviceData(decoded)
                writeRoleCookie(decoded)
                // The very token in use, from a callback that was loaded twice, is no new login: no check would start for it.
                set((state) => ({ token, renewable, user: sessionUser(decoded), loginId: state.loginId + (token === state.token ? 0 : 1) }))
            },
            continueLogin: (token, renewable) => {
                if (isPersonaPage() || !isSameAccount(get().token, token)) return false
                const decoded = readSession(token)
                bindAccountLogin(decoded.sub, accountIdOf(decoded))
                writeRoleCookie(decoded)
                set(({ user }) => ({ token, renewable, user: keepUser(user, sessionUser(decoded)) }))
                return true
            },
            // Keeps the in-progress workout and failed-save backup (owned by the account, see
            // utils/accountScopedStorage) so the same account can resume after logging in again.
            logout: (options?: LogoutOptions) => {
                if (isPersonaPage()) return options?.expired ? endPersona("refused") : leavePersona()
                const replaced = isReplacedByAnotherAccount(get().token)
                purgeObsoleteDemoData()
                // Kept per tab, so it is always this account's.
                clearSupplementChat()
                if (options?.withdrawn === true && !replaced) {
                    forgetJoinedHere()
                    forgetAccountData()
                }
                if (!replaced) clearRoleCookie()
                const endOnServer = !replaced && (options?.expired !== true || get().renewable)
                endLogin(replaced, () => set({ token: null, user: null, renewable: false }))
                if (endOnServer) requestLogout()
            },
            clearToken: () => {
                if (isPersonaPage()) return endPersona("refused")
                const replaced = isReplacedByAnotherAccount(get().token)
                if (!replaced) clearRoleCookie()
                endLogin(replaced, () => set({ token: null, renewable: false }))
            },
        }),
        {
            name: AUTH_STORAGE_KEY,
            storage: createJSONStorage(() => (isPersonaPage() ? roleLogin : savedByChange(localStorage))),
            // 초기화 시점에 isLoading을 true로 유지하기 위해 부분적으로만 저장할 수도 있음
            partialize: (state) => ({ token: state.token, user: state.user, renewable: state.renewable }),
            merge: (persisted, current) => {
                const { token, renewable } = (persisted ?? {}) as { token?: string; renewable?: unknown }
                const signedOut = { ...current, token: null, user: null, renewable: false }
                if (!token) return signedOut
                try {
                    const user = keepUser(current.user, (isPersonaPage() ? roleUser : sessionUser)(readSession(token)))
                    // Absent in a login saved before renewals existed. It never gets one afterwards.
                    return { ...current, token, user, renewable: renewable === true }
                } catch {
                    return signedOut
                }
            },
            // Re-set the role cookie from the persisted token so /admin (proxy.ts) keeps working
            // after a browser restart dropped the cookie.
            onRehydrateStorage: () => (state) => {
                if (isPersonaPage()) {
                    // The workout screens keep their data under the role, in its own storage. Cookies stay the owner's.
                    if (state?.user) bindAccountLogin(state.user.email, state.user.id)
                    if (state?.user) claimAccountData(state.user.id)
                    return
                }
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

if (isPersonaPage()) {
    subscribePersona(() => {
        const page = getPersonaPage()
        // After the end the screens are gone (PersonaBoundary) and the page is leaving. Nobody is to be sent to /login.
        if (page.mode !== "active" || page.entry.token === useAuthStore.getState().token) return
        useAuthStore.setState({ token: page.entry.token })
    })
}
