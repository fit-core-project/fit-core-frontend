import { ButtonLink, Section, Surface } from "@/components/ui"
import type { Membership } from "../members/membersApi"
import { memberWeightHref, WEIGHT_PATH } from "./weightModel"

const ENTRY = {
    MEMBER: {
        title: "무게 공유와 받은 처방",
        body: "내 무게 기록을 트레이너에게 보여 줄지 골라요. 처음에는 꺼져 있고, 언제든지 바로 끌 수 있어요.",
        action: "무게 공유 관리하기",
    },
    TRAINER: {
        title: "회원별 무게 처방",
        body: "무게 공유를 켠 회원에게 운동별 무게와 횟수를 정해 주고, 실제 기록과 비교해요.",
        action: "무게 처방하기",
    },
} as const

/** The way in from the trainer screen. */
export function WeightEntry({ viewer }: { viewer: keyof typeof ENTRY }) {
    const { title, body, action } = ENTRY[viewer]
    return (
        <Section title={title}>
            <Surface className="flex flex-col gap-4">
                <p className="text-body-sm text-ink-2">{body}</p>
                <ButtonLink href={WEIGHT_PATH} variant="secondary" size="lg" block>
                    {action}
                </ButtonLink>
            </Surface>
        </Section>
    )
}

/** On a member's row. Only a connected member has a link, and whether they share is asked when it opens. */
export function MemberWeightLink({ member, name }: { member: Membership; name: string }) {
    if (member.linkId === null) return null
    return (
        <ButtonLink href={memberWeightHref(member.linkId)} variant="ghost" aria-label={`${name}, 무게 처방`}>
            무게 처방
        </ButtonLink>
    )
}
