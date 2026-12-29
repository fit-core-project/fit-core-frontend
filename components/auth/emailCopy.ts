import type { EmailAuthFailure, EmailAuthProblem } from "@/lib/auth/emailAuthApi"

export interface ProblemText {
    title: string
    body: string
}

const text = (title: string, body: string): ProblemText => ({ title, body })

/** Fixed sentences only: nothing from a server answer is shown. */
const PROBLEMS: Record<EmailAuthFailure, ProblemText> = {
    email: text("이메일 주소를 확인해 주세요", "받을 수 있는 주소인지 다시 확인해 주세요."),
    password: text("이 비밀번호는 쓸 수 없어요", "다른 비밀번호로 바꿔 주세요. 메일 코드는 그대로 쓸 수 있어요."),
    code: text("코드가 맞지 않거나 시간이 지났어요", "가장 최근 메일의 코드인지 확인해 주세요. 계속 안 되면 새 코드를 받아 주세요."),
    login: text("이메일이나 비밀번호가 맞지 않아요", "다시 확인해 주세요. 소셜 계정으로 가입했다면 그 버튼으로 로그인해 주세요."),
    invitationRequired: text("초대가 필요해요", "받은 초대 링크를 다시 열거나 코드를 붙여 넣어 주세요."),
    // A trainer without a free seat gives the same answer as a dead invitation, and the invitation is still good then.
    invitationInvalid: text(
        "이 초대로 가입하지 못했어요",
        "이미 썼거나 기간이 끝났거나, 트레이너의 정원이 찼을 수 있어요. 만들어진 계정은 없어요. 초대한 분에게 확인한 뒤 같은 링크로 다시 시도하거나 새 링크를 받아 주세요.",
    ),
    invitationUnavailable: text("지금은 가입할 수 없어요", "초대를 확인하지 못했어요. 만들어진 계정은 없어요. 잠시 뒤 다시 시도해 주세요."),
    registered: text("이미 가입한 이메일이에요", "이 이메일로 로그인해 주세요. 비밀번호를 잊었다면 다시 정할 수 있어요."),
    linked: text("이미 이메일 로그인이 있어요", "이 계정에는 이메일 로그인을 하나만 둘 수 있어요."),
    reverse: text("반대 방향으로 연결해야 해요", "그 이메일 계정에 기록이 있어요. 이메일로 로그인한 뒤, 프로필에서 지금 쓰는 소셜 계정을 연결해 주세요."),
    conflict: text("두 계정을 연결할 수 없어요", "양쪽에 모두 기록이 있어요. 기록은 합치거나 지우지 않았고 바뀐 것도 없어요."),
    changed: text("계정 상태가 바뀌었어요", "화면을 새로고침해 지금 상태를 확인해 주세요."),
    reauth: text("안전을 위해 다시 로그인해 주세요", "로그인한 지 5분이 지나면 로그인 방법을 바꿀 수 없어요. 다시 로그인한 뒤 이어서 해 주세요."),
    unlinkForbidden: text("지금 쓰는 로그인은 해제할 수 없어요", "소셜 계정으로 다시 로그인한 뒤 해제해 주세요."),
    busy: text("다른 요청과 겹쳤어요", "바뀐 것은 없어요. 잠시 뒤 다시 눌러 주세요."),
    limited: text("요청이 너무 많았어요", "잠시 뒤 다시 시도해 주세요."),
    unavailable: text("지금은 메일을 보낼 수 없어요", "잠시 뒤 다시 시도해 주세요. 카카오·네이버·구글은 그대로 쓸 수 있어요."),
    unsupported: text("지금은 이메일을 쓸 수 없어요", "카카오·네이버·구글 계정을 이용해 주세요."),
    session: text("로그인한 계정이 바뀌었어요", "화면을 새로고침한 뒤 다시 시도해 주세요."),
    rejected: text("요청을 처리하지 못했어요", "입력한 내용을 확인하고 다시 시도해 주세요."),
    unknown: text("응답을 받지 못했어요", "인터넷 연결을 확인하고 다시 시도해 주세요."),
}

export function waitText(seconds: number): string {
    return seconds < 60 ? `${seconds}초 뒤에 다시 시도해 주세요.` : `${Math.ceil(seconds / 60)}분 뒤에 다시 시도해 주세요.`
}

export function problemText({ kind, retryAfterSec }: EmailAuthProblem): ProblemText {
    const known = PROBLEMS[kind]
    return kind === "limited" && retryAfterSec !== null ? { ...known, body: waitText(retryAfterSec) } : known
}
