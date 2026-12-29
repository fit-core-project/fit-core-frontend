import type { InviteFailure, InviteProblem } from "@/lib/invite/invitationApi"
import type { InviteKind } from "@/lib/invite/inviteCode"
import { formatKstDateTime } from "@/app/trainer/format"
import { waitText, type ProblemText } from "./emailCopy"

/** What an invitation is, before anybody accepts it. */
export function inviteText(kind: InviteKind | null, inviterName: string): ProblemText {
    switch (kind) {
        case "TRAINER":
            return { title: "트레이너로 초대받았어요", body: "수락하면 회원을 초대하고 관리하는 트레이너 계정이 돼요." }
        case "MEMBER":
            return { title: `${inviterName} 트레이너가 초대했어요`, body: "수락하면 바로 연결돼요. 내 기록은 따로 공유하기 전까지 트레이너에게 보이지 않아요." }
        case "APPLICATION":
            return { title: `${inviterName} 트레이너에게 신청해요`, body: "신청을 보내면 트레이너가 확인하고 승인해요. 승인되기 전에는 연결되지 않아요." }
        case "DELEGATION":
            return { title: "관리 권한 초대를 받았어요", body: "초대받은 이메일로 가입한 뒤, 받은 링크를 다시 열어 권한을 켜요." }
        default:
            return { title: "초대를 받았어요", body: "초대 내용은 가입하거나 로그인할 때 확인해요." }
    }
}

export const expiryText = (expiresAt: string | null): string | null => (expiresAt ? `${formatKstDateTime(expiresAt)}까지 쓸 수 있어요.` : null)

const PROBLEMS: Record<InviteFailure, ProblemText> = {
    invalid: { title: "쓸 수 없는 초대예요", body: "이미 썼거나 기간이 끝났을 수 있어요. 초대한 분에게 새 링크를 받아 주세요." },
    consent: { title: "트레이너 기능 안내에 동의해 주세요", body: "아래 안내를 읽고 동의하면 이어서 받을 수 있어요. 초대는 그대로예요." },
    consentChanged: { title: "안내 내용이 바뀌었어요", body: "새 안내를 다시 읽고 동의해 주세요. 초대는 그대로예요." },
    full: { title: "트레이너의 정원이 찼어요", body: "초대는 쓰지 않았어요. 트레이너에게 알리고, 자리가 나면 이 초대로 다시 연결해 주세요." },
    hasTrainer: {
        title: "이미 연결된 트레이너가 있어요",
        body: "트레이너는 한 번에 한 명만 연결할 수 있어요. 지금 연결은 그대로예요. 트레이너를 바꾸려면 지금 연결을 먼저 끝낸 뒤 이 초대를 다시 열어 주세요.",
    },
    conflict: { title: "초대를 받지 못했어요", body: "연결 상태가 바뀌었어요. 지금 상태를 확인한 뒤 다시 시도해 주세요." },
    forbidden: { title: "이 계정으로는 받을 수 없어요", body: "초대는 일반 회원 계정으로만 받을 수 있어요. 초대는 쓰지 않았어요." },
    limited: { title: "확인을 너무 자주 했어요", body: "잠시 뒤 다시 시도해 주세요." },
    signIn: { title: "다시 로그인해 주세요", body: "로그인한 뒤 초대 링크를 한 번 더 열어 주세요." },
    session: { title: "로그인한 계정이 바뀌었어요", body: "화면을 새로고침한 뒤 초대 링크를 다시 열어 주세요." },
    unsupported: { title: "지금은 초대를 받을 수 없어요", body: "초대 기능이 아직 열리지 않았어요. 잠시 뒤 링크를 다시 열어 주세요." },
    unknown: { title: "초대를 확인하지 못했어요", body: "인터넷 연결을 확인하고 다시 시도해 주세요." },
}

export function inviteProblemText({ kind, retryAfterSec }: InviteProblem): ProblemText {
    const known = PROBLEMS[kind]
    return kind === "limited" && retryAfterSec !== null ? { ...known, body: waitText(retryAfterSec) } : known
}

/** After the request has left, a missing answer does not mean that nothing happened. */
export const ACCEPT_UNKNOWN: ProblemText = {
    title: "수락 결과를 확인하지 못했어요",
    body: "이미 처리됐을 수도 있어요. 연결을 확인한 뒤 다시 눌러 주세요. 두 번 눌러도 두 번 연결되지는 않아요.",
}

/** The same for a trainer invitation, which ends the login when it has worked. */
export const TRAINER_ACCEPT_UNKNOWN: ProblemText = {
    title: "수락 결과를 확인하지 못했어요",
    body: "이미 트레이너가 됐을 수도 있어요. 로그아웃됐다면 다시 로그인해 확인하고, 그대로라면 다시 눌러 주세요.",
}
