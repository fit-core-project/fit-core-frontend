import type { LinkState, OwnerProvider } from "./ownerLinkApi"
import type { Arrival, ConfirmOutcome, StartOutcome, UnlinkOutcome } from "./ownerLinkFlow"

/** Fixed sentences only: nothing from a server answer, an error or the pending request is ever shown. */
export interface Message {
    tone: "info" | "danger"
    title: string
    body: string
    /** The next step is a login, so offer the way to the login page. */
    login?: true
}

export const PROVIDER_NAME: Record<OwnerProvider, string> = { kakao: "카카오", naver: "네이버", google: "구글" }

const info = (title: string, body: string): Message => ({ tone: "info", title, body })
const danger = (title: string, body: string): Message => ({ tone: "danger", title, body })

/** One line under each provider: what it is now and what can be done with it. */
export const STATE_TEXT: Record<LinkState, string> = {
    unknown: "연결 상태가 확인되면 쓸 수 있어요.",
    available: "연결할 수 있어요. 이 계정에 직접 로그인해 본인 계정인지 확인해요.",
    current: "지금 로그인한 방법이에요. 쓰고 있는 로그인은 해제할 수 없어요.",
    only: "하나뿐인 로그인 방법이라 해제할 수 없어요.",
    protected: "서비스 소유자 계정의 기본 로그인이라 해제할 수 없어요.",
    locked: "연결돼 있어요. 지금 로그인한 방법을 확인할 수 없어 해제를 막아 두었어요.",
    linked: "연결돼 있어요. 이 방법으로도 지금 프로필에 로그인할 수 있어요.",
}

export const introText = (providers: readonly OwnerProvider[]): string =>
    `${providers.map((provider) => PROVIDER_NAME[provider]).join("·")} 버튼을 누르면 그 계정에 직접 로그인해 본인 계정인지 확인해요. ` +
    "시작 후 5분 안에 돌아와 연결을 확정해 주세요. 핏코어 기록이 없는 빈 계정만 연결할 수 있고, 이메일이 같다고 자동으로 연결하지 않아요. " +
    "연결하거나 해제할 때 로그인한 지 5분이 지났다면 다시 로그인해야 해요."

export const confirmText = (provider: OwnerProvider) => ({
    title: `${PROVIDER_NAME[provider]} 계정을 지금 프로필에 연결할까요?`,
    points: [
        `방금 로그인한 ${PROVIDER_NAME[provider]} 계정이 본인 계정이고 핏코어 기록이 없는 빈 계정인지 직접 확인해 주세요.`,
        "기록이 있는 계정은 연결되지 않아요. 이메일이 같은지는 비교하지 않아요.",
        "연결해도 지금 로그인과 기록, 권한은 그대로예요. 끝나면 프로필을 새로 불러와요.",
    ],
})

export const unlinkText = (provider: OwnerProvider) => ({
    title: `${PROVIDER_NAME[provider]} 연결을 해제할까요?`,
    points: [
        `해제하면 ${PROVIDER_NAME[provider]}로는 지금 프로필에 로그인할 수 없어요.`,
        "지금 로그인과 이 프로필의 기록, 권한은 그대로예요.",
    ],
})

export const linkedText = (provider: OwnerProvider): string => `${PROVIDER_NAME[provider]} 계정을 연결했어요`
export const unlinkedText = (provider: OwnerProvider): string => `${PROVIDER_NAME[provider]} 연결을 해제했어요`
export const REFRESHING = "로그인은 그대로 두고 프로필을 새로 불러오고 있어요."

export const DISCOVERY_FAILED = danger(
    "소셜 계정 연결 상태를 확인하지 못했어요",
    "상태를 확인할 때까지 연결과 해제를 쓸 수 없어요. 잠시 뒤 다시 확인해 주세요.",
)

export const LOGIN_LABEL = "로그인 화면으로 가기"
export const CURRENT_UNKNOWN: Message = {
    ...info("지금 어떤 방법으로 로그인했는지 확인할 수 없어요", "다시 로그인하면 연결을 해제할 수 있어요. 지금 로그인과 기록은 그대로예요."),
    login: true,
}

export const CANCELED = info("연결을 취소했어요", "지금 로그인한 계정은 그대로예요.")
export const UNLINK_CANCELED = info("연결 해제를 취소했어요", "연결은 그대로예요.")
export const ABANDONED = info("마치지 않은 연결 요청을 지웠어요", "연결하려면 아래 버튼으로 다시 시작해 주세요.")
const SESSION = danger("로그인한 계정이 바뀌어 연결을 멈췄어요", "화면을 새로고침한 뒤 다시 시도해 주세요.")
const MISSING = danger("이 창에서 시작한 연결 요청을 찾지 못했어요", "지금 로그인한 계정은 그대로예요. 아래 버튼으로 다시 시작해 주세요.")
const REAUTH: Message = {
    ...danger(
        "안전을 위해 다시 로그인해 주세요",
        "로그인한 지 5분이 지나면 연결을 바꿀 수 없어요. 지금 쓰는 계정으로 다시 로그인한 뒤 처음부터 시작해 주세요. 바뀐 것은 없어요.",
    ),
    login: true,
}
const FORBIDDEN = danger(
    "이 연결 요청을 쓸 수 없어요",
    "확인 시간이 지났거나 연결할 수 없는 계정이에요. 지금 로그인한 계정과 기록은 그대로예요.",
)
const CONFLICT = danger(
    "이 계정은 연결할 수 없어요",
    "두 계정을 안전하게 연결할 수 없어 멈췄어요. 기록은 합치거나 지우지 않았고, 지금 로그인한 계정도 그대로예요.",
)
const reverse = (provider: OwnerProvider): Message => ({
    ...danger(
        "반대 방향으로 연결해야 해요",
        `${PROVIDER_NAME[provider]} 계정에 기록이 있거나 그 계정을 먼저 만들었어요. 기록을 지키려고 연결하지 않았어요. ` +
            `${PROVIDER_NAME[provider]}로 로그인한 뒤 그 프로필에서 지금 쓰는 계정을 연결해 주세요.`,
    ),
    login: true,
})

/** After an answer got lost, a later "no" may only mean that the first request had already worked. */
export const UNCERTAIN = danger("앞선 요청이 처리됐는지 확인하지 못했어요", "화면을 새로고침해 연결 상태를 확인해 주세요.")

export const ARRIVAL_MESSAGE: Record<Arrival["kind"], Message | null> = {
    none: null,
    verified: null,
    confirming: null,
    linked: null,
    abandoned: ABANDONED,
    missing: MISSING,
    otherAccount: danger(
        "연결을 시작한 계정과 지금 로그인한 계정이 달라요",
        "연결 요청을 지웠어요. 연결할 프로필의 계정으로 로그인한 뒤 다시 시작해 주세요.",
    ),
    failed: danger("계정 확인을 마치지 못했어요", "연결하지 않았어요. 지금 로그인한 계정은 그대로예요. 아래 버튼으로 다시 시도해 주세요."),
}

const START_MESSAGE: Record<Exclude<StartOutcome, "leaving" | "canceled" | "reverse">, Message> = {
    session: SESSION,
    reauth: REAUTH,
    forbidden: danger("연결을 시작할 수 없어요", "지금 로그인한 계정으로는 이 연결을 쓸 수 없어요. 계정과 기록은 그대로예요."),
    conflict: CONFLICT,
    rejected: danger("연결을 시작하지 못했어요", "아직 바뀐 것은 없어요. 잠시 뒤 다시 시도해 주세요."),
    unknown: danger("연결을 시작하지 못했어요", "아직 바뀐 것은 없어요. 인터넷 연결을 확인하고 다시 시도해 주세요."),
    storage: danger("연결을 시작하지 못했어요", "브라우저가 임시 저장을 막고 있어요. 저장을 허용한 뒤 다시 시도해 주세요."),
}

const CONFIRM_MESSAGE: Record<Exclude<ConfirmOutcome, "linked" | "reverse">, Message> = {
    // The request had left already, so do not say that it stopped.
    session: danger("로그인한 계정이 바뀌어 연결 결과를 확인하지 못했어요", "연결을 시작한 계정으로 다시 로그인해 연결 상태를 확인해 주세요."),
    missing: MISSING,
    reauth: REAUTH,
    forbidden: FORBIDDEN,
    conflict: CONFLICT,
    rejected: danger("연결하지 못했어요", "지금 로그인한 계정은 그대로예요. 아래 버튼으로 처음부터 다시 시작해 주세요."),
    unknown: danger("연결 결과를 확인하지 못했어요", "이미 연결됐을 수도 있어요. 인터넷 연결을 확인하고 다시 시도해 주세요."),
}

const UNLINK_REFUSED = danger(
    "연결을 해제하지 못했어요",
    "지금 로그인한 방법이나 하나뿐인 로그인 방법은 해제할 수 없어요. 로그인과 기록은 그대로예요.",
)
const UNLINK_MESSAGE: Record<UnlinkOutcome, Message> = {
    unlinked: info("연결을 해제했어요", "지금 로그인과 이 프로필의 기록은 그대로예요."),
    session: danger("로그인한 계정이 바뀌어 해제 결과를 확인하지 못했어요", "해제를 시작한 계정으로 다시 로그인해 연결 상태를 확인해 주세요."),
    reauth: REAUTH,
    forbidden: UNLINK_REFUSED,
    reverse: UNLINK_REFUSED,
    conflict: UNLINK_REFUSED,
    rejected: danger("연결을 해제하지 못했어요", "아래에서 연결 상태를 확인한 뒤 다시 시도해 주세요. 로그인과 기록은 그대로예요."),
    unknown: danger("해제 결과를 확인하지 못했어요", "이미 해제됐을 수도 있어요. 아래에서 연결 상태를 확인해 주세요."),
}

export const startMessage = (outcome: Exclude<StartOutcome, "leaving" | "canceled">, provider: OwnerProvider): Message =>
    outcome === "reverse" ? reverse(provider) : START_MESSAGE[outcome]

export const confirmMessage = (outcome: Exclude<ConfirmOutcome, "linked">, provider: OwnerProvider): Message =>
    outcome === "reverse" ? reverse(provider) : CONFIRM_MESSAGE[outcome]

export const unlinkMessage = (outcome: UnlinkOutcome): Message => UNLINK_MESSAGE[outcome]
