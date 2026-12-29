import axios, {
    AxiosError,
    AxiosInstance,
    AxiosRequestConfig,
    AxiosRequestHeaders,
    AxiosRequestTransformer,
    InternalAxiosRequestConfig,
} from "axios"
import qs from "qs"
import { toast } from "sonner"
import { parsePersonaBudget } from "@/app/admin/sandbox/_lib/sandboxContract"
import { decodeSession } from "@/app/trainer/session"
import { isTrainerEnabled } from "@/app/trainer/flag"
import {
    AI_NOT_READY_COPY,
    AI_READINESS_PATH,
    AI_READINESS_TIMEOUT_MS,
    readinessFromError,
    readReadiness,
} from "@/lib/axios/aiReadiness"
import { AiAccessError, isAiNotReady, readinessFeature, requireAllowance } from "@/lib/axios/paidAccess"
import { VIEW_MODE_PATH } from "@/lib/axios/viewModePath"
import { isDemoMode } from "@/utils/demoMode"
import { isNotEmpty } from "@/lib/utill/DataUtil"
import { useAuthStore } from "@/store/authStore"
import { activePersona, isPersonaPage, leavePersona } from "@/lib/persona/page"
import {
    acceptPersonaAnswer,
    closePersonaRequest,
    openPersonaRequest,
    refusePersonaAnswer,
    signPersonaRequest,
} from "@/lib/persona/transport"
import { renewAfterRefusal, tokenForRequest } from "@/lib/session/renewal"
import { isSameAccount, isSameLogin, readStoredLogin } from "@/lib/session/token"
import { buildLoginUrl, isUnsavedWorkPath, rememberReturnPath } from "@/lib/axios/authRedirect"
import {
    AUTH_EXPIRED_FLAG,
    isAiRequestUrl,
    isCanceledError,
    isWorkoutSaveRequest,
    mayRepeatAfterRenewal,
    toApiPath,
    timeoutFor,
} from "@/lib/axios/requestPolicy"

export {
    AI_TIMEOUT_MS,
    DEFAULT_TIMEOUT_MS,
    aiRequestConfig,
    createRequestController,
    isAuthExpiredError,
    isCanceledError,
    isTimeoutError,
} from "@/lib/axios/requestPolicy"

export interface IAxiosController extends AxiosInstance {
    defaults: AxiosInstance["defaults"]
    request<T = unknown, D = unknown>(config: AxiosRequestConfig<D>): Promise<T>
    get<T = unknown, D = unknown>(url: string, config?: AxiosRequestConfig<D>): Promise<T>
    delete<T = unknown, D = unknown>(url: string, config?: AxiosRequestConfig<D>): Promise<T>
    multipleDelete?<T = unknown, D = unknown>(
        url: string,
        data?: D,
        config?: AxiosRequestConfig<D>
    ): Promise<T>
    head<T = unknown, D = unknown>(url: string, config?: AxiosRequestConfig<D>): Promise<T>
    options<T = unknown, D = unknown>(url: string, config?: AxiosRequestConfig<D>): Promise<T>
    post<T = unknown, D = unknown>(
        url: string,
        data?: D,
        config?: AxiosRequestConfig<D>
    ): Promise<T>
    put<T = unknown, D = unknown>(
        url: string,
        data?: D,
        config?: AxiosRequestConfig<D>
    ): Promise<T>
    patch<T = unknown, D = unknown>(
        url: string,
        data?: D,
        config?: AxiosRequestConfig<D>
    ): Promise<T>
    postForm<T = unknown, D = unknown>(
        url: string,
        data?: D,
        config?: AxiosRequestConfig<D>
    ): Promise<T>
    putForm<T = unknown, D = unknown>(
        url: string,
        data?: D,
        config?: AxiosRequestConfig<D>
    ): Promise<T>
    patchForm<T = unknown, D = unknown>(
        url: string,
        data?: D,
        config?: AxiosRequestConfig<D>
    ): Promise<T>
}

const dateTransformer = (data: unknown, header: AxiosRequestHeaders): unknown => {
    if (data instanceof FormData) {
        return data
    } else if (data instanceof Date) {
        return data
    } else if (data instanceof File) {
        return data
    } else if (Array.isArray(data)) {
        return data.map((value) => dateTransformer(value, header))
    } else if (data !== null && typeof data === "object" && isNotEmpty(data)) {
        return Object.fromEntries(
            Object.entries(data as Record<string, unknown>).map(([key, value]) => [key, dateTransformer(value, header)])
        )
    }
    return data
}

const AxiosController: IAxiosController = axios.create({
    baseURL: process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL,
    withCredentials: true,
    paramsSerializer: (params: unknown) => {
        return qs.stringify(params, { arrayFormat: "repeat" })
    },
    transformRequest: [
        dateTransformer,
        ...(Array.isArray(axios.defaults.transformRequest)
            ? axios.defaults.transformRequest
            : ([axios.defaults.transformRequest] as AxiosRequestTransformer[])),
    ],
    // No instance timeout: the request interceptor picks one per URL (30s default, 90s for AI calls).
    onUploadProgress: () => {},
    onDownloadProgress: () => {},
})

/** A request sent again after a renewal carries the token the server refused, so it is never sent a third time. */
type RepeatableConfig = InternalAxiosRequestConfig & { fitcoreRepeatOf?: string }

/** For a request that has no answer to show, like one without a connection. The login is not the reason to give. */
const withoutAnswer = (config: InternalAxiosRequestConfig) =>
    new AxiosError("Network Error", AxiosError.ERR_NETWORK, config)

const prepareRequest =
    async (config: RepeatableConfig) => {
        const isPaid = config.method === "post" && isAiRequestUrl(config.url)
        const token = typeof window === "undefined" ? null : await tokenForRequest().catch(() => {
            throw isPaid ? new AiAccessError("paidUnavailable") : withoutAnswer(config)
        })
        // Signed in as someone else since the first time: the request is not theirs.
        if (config.fitcoreRepeatOf && !isSameAccount(token, config.fitcoreRepeatOf)) throw withoutAnswer(config)
        if (token) config.headers.Authorization = `Bearer ${token}`

        if (isPaid) {
            const session = decodeSession(token)
            if (isDemoMode() || !session || session.demo) throw new AiAccessError("paidUnavailable")
            if (!isTrainerEnabled()) throw new AiAccessError("paidUnavailable")
            // A token renewed in the meantime is still the same login. Another account or role is not.
            const requireSameLogin = () => {
                const stored = readStoredLogin().token
                if (!isSameLogin(token, useAuthStore.getState().token) || !isSameLogin(token, stored) || isDemoMode()) {
                    throw new AiAccessError("paidUnavailable")
                }
                config.headers.Authorization = `Bearer ${stored}`
            }
            requireSameLogin()
            // The same checks for every role. Only these two queries leave the device before the server allows AI, and
            // an earlier answer is never reused.
            const budget = await AxiosController.get<unknown>("/api/trainer/ai-budget/me", { signal: config.signal })
                .catch((error: unknown) => {
                    if (isCanceledError(error)) throw error
                    throw new AiAccessError("paidUnavailable")
                })
            requireSameLogin()
            const path = toApiPath(config.url).split(/[?#]/)[0].replace(/\/+$/, "")
            // A test role has its own counts. The owner's, which have no limit, would be an answer about somebody else.
            // Without the role's name, its own answer without a daily limit would be refused as somebody else's.
            requireAllowance(path, budget, isPersonaPage() ? (data) => parsePersonaBudget(data, activePersona()?.persona) : undefined)

            const feature = readinessFeature(path)
            if (feature) {
                const readiness = await AxiosController.get<unknown>(AI_READINESS_PATH, { signal: config.signal, timeout: AI_READINESS_TIMEOUT_MS })
                    .then((data) => readReadiness(data, feature), (error: unknown) => {
                        if (isCanceledError(error)) throw error
                        return readinessFromError(error)
                    })
                requireSameLogin()
                // A server without this endpoint still enforces the budget itself, so it keeps working as before.
                if (readiness !== "ready" && readiness !== "legacy") {
                    throw new AiAccessError("paidUnavailable", readiness === "notReady")
                }
            }
        }

        config.timeout = timeoutFor(config.url, config.timeout)

        return config
    }

AxiosController.interceptors.request.use(
    async (config: RepeatableConfig) => {
        if (!isPersonaPage()) return prepareRequest(config)
        openPersonaRequest(config)
        try {
            return signPersonaRequest(await prepareRequest(config))
        } catch (error) {
            closePersonaRequest(config)
            throw error
        }
    },
    (error) => {
        return Promise.reject(error)
    }
)

const SESSION_EXPIRED_MESSAGE = "로그인이 만료됐어요"
const HARD_REDIRECT_DELAY_MS = 1200
let handlingExpiry = false

function currentPath(): string {
    return `${window.location.pathname}${window.location.search}`
}

/**
 * Sends the user to /login and remembers where they were. Safe to call from pages
 * (e.g. the workout player's "다시 로그인" button after it has kept its payload). A test role has no login of its own to go
 * back to, so its owner chooses the role again.
 */
export function redirectToLogin(returnPath?: string): void {
    if (typeof window === "undefined") return
    if (isPersonaPage()) return leavePersona()
    const target = returnPath ?? currentPath()
    rememberReturnPath(target)
    if (window.location.pathname === "/login") return
    window.location.assign(buildLoginUrl(target))
}

function handleSessionExpired() {
    if (handlingExpiry) return
    handlingExpiry = true
    const returnPath = currentPath()
    rememberReturnPath(returnPath)
    toast.error(SESSION_EXPIRED_MESSAGE, { description: "다시 로그인해 주세요.", id: "session-expired" })
    // Clears token, user and the fit-core-role cookie. The route guard soft-navigates protected
    // pages to /login (the toast survives that); public pages get a delayed hard redirect.
    useAuthStore.getState().logout({ expired: true })
    window.setTimeout(() => {
        handlingExpiry = false
        if (window.location.pathname !== "/login") {
            window.location.assign(buildLoginUrl(returnPath))
        }
    }, HARD_REDIRECT_DELAY_MS)
}

/** The token a request was sent with. */
function sentToken(config: RepeatableConfig | undefined): string | null {
    const header = config?.headers?.Authorization
    return typeof header === "string" && header.startsWith("Bearer ") ? header.slice("Bearer ".length) : null
}

// [추가] 응답 인터셉터: 401이면 로그인을 한 번 갱신하고, 갱신할 수 없을 때만 로그아웃 처리
AxiosController.interceptors.response.use(
    (response) => {
        if (isPersonaPage()) acceptPersonaAnswer(response)
        return response.data // response.data만 바로 반환하도록 설정하면 편리합니다!
    },
    async (error) => {
        // Reached by a refused preflight as well as a late server answer. The caller still gets the error and its draft.
        if (!isCanceledError(error) && typeof window !== "undefined" && isAiNotReady(error)) {
            toast.error(AI_NOT_READY_COPY, { id: "ai-not-ready" })
        }
        // None of what follows may happen to a test role: it would renew, or end, the owner's login.
        if (isPersonaPage()) return refusePersonaAnswer(error, (config) => AxiosController.request(config))
        if (isCanceledError(error)) return Promise.reject(error)

        if (error?.response?.status === 401 && typeof window !== "undefined") {
            const config: RepeatableConfig | undefined = error.config
            const sent = sentToken(config)
            // These two: an older server can answer 401 for a route it does not have, which says nothing about the login.
            if (config && sent && config.url !== AI_READINESS_PATH && config.url !== VIEW_MODE_PATH) {
                const outcome = config.fitcoreRepeatOf ? "ended" : await renewAfterRefusal(sent)
                if (outcome === "renewed" && mayRepeatAfterRenewal(config)) {
                    const again: RepeatableConfig = { ...config, fitcoreRepeatOf: sent }
                    return AxiosController.request(again)
                }
                // The login goes on, or that is not certain. Asking to sign in again would be wrong; the caller lets the
                // member try again.
                if (outcome === "renewed" || outcome === "unavailable") return Promise.reject(withoutAnswer(config))

                // Workout save, or any call made from the player: keep the token and stay on the page so
                // the player keeps its payload and offers re-login (see redirectToLogin / isAuthExpiredError).
                const keepSession = isWorkoutSaveRequest(config.method, config.url) || isUnsavedWorkPath(window.location.pathname)
                // An answer about an earlier login must not end the one in use.
                if (!keepSession && readStoredLogin().token === sent) handleSessionExpired()
            }
            error[AUTH_EXPIRED_FLAG] = true
        }
        return Promise.reject(error)
    }
)

AxiosController.multipleDelete = async function <T = unknown, D = unknown>(
    url: string,
    data?: D,
    config?: AxiosRequestConfig<D>
): Promise<T> {
    return this.delete(url, { ...config, data })
}

export default AxiosController
