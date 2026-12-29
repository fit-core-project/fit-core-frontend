import { ButtonLink, Notice, Section, Surface } from "@/components/ui"
import { MEMBERS_PATH } from "./membersModel"

const GUIDE = {
    MEMBER: [
        ["초대 링크", "트레이너가 나에게 보낸 링크예요. 열어서 로그인하고 동의하면 바로 연결돼요."],
        ["참여 코드", "트레이너에게 회원으로 신청할 때 써요. 트레이너가 승인해야 연결돼요."],
        ["루틴 초대 코드", "연결된 뒤 트레이너가 보낸 루틴을 받을 때 써요."],
        ["기록 공유", "승인과 별개예요. 내가 직접 고르기 전에는 트레이너가 내 기록을 볼 수 없어요."],
    ],
    TRAINER: [
        ["회원 초대 링크", "한 사람에게 보내는 링크예요. 받은 회원이 동의하면 승인 없이 바로 연결되고 자리를 써요."],
        ["신청 QR과 참여 코드", "회원이 나에게 신청할 때 써요. 신청을 승인해야 연결되고 자리를 써요."],
        ["루틴 초대 코드", "연결된 회원에게 루틴을 코드로 보낼 때 써요. 같은 회원에게 여러 번 보내도 자리는 하나만 써요."],
        ["기록 공유", "승인과 별개예요. 회원이 직접 고른 기록만 볼 수 있어요."],
    ],
} as const

export type Viewer = keyof typeof GUIDE

export function MembershipGuide({ viewer }: { viewer: Viewer }) {
    return (
        <dl className="flex flex-col gap-3">
            {GUIDE[viewer].map(([term, meaning]) => (
                <div key={term}>
                    <dt className="text-body-sm font-bold text-ink">{term}</dt>
                    <dd className="mt-0.5 text-body-sm text-ink-2">{meaning}</dd>
                </div>
            ))}
        </dl>
    )
}

/** The way from the routine invite screen to the separate application screen. */
export function MembershipEntry({ viewer }: { viewer: Viewer }) {
    return (
        <Section title={viewer === "TRAINER" ? "회원 관리" : "회원 신청"}>
            <Surface className="flex flex-col gap-4">
                <MembershipGuide viewer={viewer} />
                <ButtonLink href={MEMBERS_PATH} variant="secondary" size="lg" block>
                    {viewer === "TRAINER" ? "신청 승인과 정원 보기" : "회원 신청과 상태 보기"}
                </ButtonLink>
            </Surface>
        </Section>
    )
}

export function ManualRecordNotice() {
    return (
        <Notice title="직접 기록은 승인 없이 무료예요">
            운동과 식단을 직접 입력하는 기능은 신청하지 않아도, 거절되거나 연결이 끊겨도 비용 없이 그대로 쓸 수 있어요. AI 기능도 회원 승인과
            상관없이, 열려 있을 때 하루 한도 안에서 쓸 수 있어요.
        </Notice>
    )
}

/** A refused routine invite. The server does not say which of these it was, so neither does this. */
export function ApprovalNeededNotice() {
    return (
        <Notice tone="danger" title="회원 승인을 먼저 확인해 주세요">
            <p>승인된 회원만 트레이너의 루틴을 받을 수 있어요. 아직 신청하지 않았거나, 승인 대기 중이거나, 연결이 끊겼으면 받을 수 없어요.</p>
            <ButtonLink href={MEMBERS_PATH} variant="secondary" className="mt-3">
                회원 신청과 상태 보기
            </ButtonLink>
        </Notice>
    )
}
