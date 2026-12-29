import { isTrainerEnabled, TRAINER_PATH } from "@/app/trainer/flag"
import { MEMBERS_PATH } from "@/app/trainer/members/membersModel"
import AuthFrame from "@/components/auth/AuthFrame"
import { ButtonLink } from "@/components/ui"
import { buildLoginUrl, LOGIN_PATH } from "@/lib/axios/authRedirect"
import type { ClaimResult } from "@/lib/invite/invitationApi"

export interface Accepted {
    result: ClaimResult["result"]
    trainerName: string
}

function doneText({ result, trainerName }: Accepted): { title: string; body: string } {
    switch (result) {
        case "TRAINER_GRANTED":
            return { title: "이제 트레이너예요", body: "권한이 바뀌어 모든 기기에서 로그아웃했어요. 다시 로그인하면 트레이너로 시작해요." }
        case "MEMBER_LINKED":
            return { title: `${trainerName} 트레이너와 연결됐어요`, body: "내 기록은 따로 공유하기 전까지 트레이너에게 보이지 않아요." }
        case "APPLICATION_PENDING":
            return { title: "신청을 보냈어요", body: `${trainerName} 트레이너가 승인하면 연결돼요. 그동안 운동은 바로 시작할 수 있어요.` }
    }
}

/** What came of the invitation. Stays on the screen after the login has ended, which a trainer invitation does. */
export default function InviteDone({ accepted }: { accepted: Accepted }) {
    const signsInAgain = accepted.result === "TRAINER_GRANTED"
    return (
        <AuthFrame {...doneText(accepted)} line="함께하면 더 꾸준하게." replacesScreen>
            <div className="flex flex-col gap-2">
                {signsInAgain ? (
                    <ButtonLink href={isTrainerEnabled() ? buildLoginUrl(TRAINER_PATH) : LOGIN_PATH} variant="primary" size="lg" block>
                        다시 로그인하기
                    </ButtonLink>
                ) : (
                    <>
                        <ButtonLink href="/" variant="primary" size="lg" block>
                            운동 시작하기
                        </ButtonLink>
                        {isTrainerEnabled() && (
                            <ButtonLink href={MEMBERS_PATH} size="lg" block>
                                트레이너 연결 보기
                            </ButtonLink>
                        )}
                    </>
                )}
            </div>
        </AuthFrame>
    )
}
