"use client"

import { RemoteSection } from "@/app/admin/accounts/_components/parts"
import { useRemote } from "@/app/admin/accounts/_lib/accessSession"
import { CodeForm } from "@/components/mfa/CodeForm"
import { Button, ButtonLink, EmptyState, Surface } from "@/components/ui"
import { ACCEPT_PATH } from "@/lib/api/staff/delegationAccessApi"
import accessApi from "@/lib/api/staff/delegationAccessClient"
import { staffOptions } from "@/lib/api/staff/staffClient"
import { researchStep } from "../_lib/researchModel"
import ResearchBoard from "./ResearchBoard"

const loadAccess = (signal: AbortSignal) => accessApi.getAccess(signal)

/**
 * A researcher is an ordinary account with a grant, so the role of GET /api/trainer/me says nothing here. The owner has no
 * way around it either. Rendered inside SignedInOnly, which starts it over for every login.
 */
export default function ResearchGate() {
    const { remote, reload } = useRemote(loadAccess)

    if (staffOptions.isIsolated()) {
        return <EmptyState title="체험 중에는 열 수 없어요" body="체험을 끝내고 실제 계정으로 로그인하면 확인할 수 있어요." />
    }
    return (
        <RemoteSection remote={remote} label="연구 권한" onRetry={reload}>
            {(access) => {
                if (access === null) return <EmptyState title="아직 열리지 않은 기능이에요" body="서버에 연구 환경이 준비되면 이곳에 표시돼요." />
                switch (researchStep(access)) {
                    case "open":
                        return <ResearchBoard verifiedUntil={access.verifiedUntil} onAccessLost={reload} />
                    case "code":
                        return (
                            <Surface tone="sunken">
                                <h2 className="text-title-sm font-bold text-ink">인증 앱의 숫자를 입력하세요</h2>
                                <p className="mb-4 mt-1 max-w-[50ch] text-body-sm text-ink">
                                    로그인할 때마다 한 번, 그 뒤에는 8시간마다 확인해요. 인증 앱을 잃어버렸다면 소유자에게 새 초대를 요청하세요.
                                </p>
                                <CodeForm submitLabel="확인하고 열기" request={(code) => accessApi.challenge(code)} onDone={reload} />
                            </Surface>
                        )
                    case "none":
                        return (
                            <EmptyState
                                title="초대받은 연구원만 열 수 있어요"
                                body="초대 링크를 받았다면 먼저 초대를 수락하세요."
                                action={
                                    <div className="flex flex-wrap justify-center gap-2">
                                        <ButtonLink href={ACCEPT_PATH} variant="primary">
                                            초대 받기
                                        </ButtonLink>
                                        <Button onClick={reload}>다시 확인</Button>
                                    </div>
                                }
                            />
                        )
                }
            }}
        </RemoteSection>
    )
}
