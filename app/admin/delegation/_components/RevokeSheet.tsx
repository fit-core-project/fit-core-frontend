"use client"

import { useState } from "react"
import { CheckboxField } from "@/app/admin/accounts/_components/parts"
import type { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { Button, Sheet } from "@/components/ui"
import { useStaffWrite } from "@/hooks/useStaffWrite"
import { GRANT_LABEL } from "@/lib/api/staff/delegationAccessApi"
import type { Grant } from "../_lib/delegationApi"
import delegationApi from "../_lib/delegationClient"
import { personLabel } from "../_lib/delegationModel"

type RevokeSheetProps = {
    grant: Grant
    open: boolean
    onClose: () => void
    onDone: () => void
    onFailed: (error: TrainerAdminError) => void
}

/** One press sends one request, and only after the person has been checked. */
export function RevokeSheet({ grant, open, onClose, onDone, onFailed }: RevokeSheetProps) {
    const { busy, send } = useStaffWrite()
    const [acknowledged, setAcknowledged] = useState(false)
    const [missing, setMissing] = useState(false)

    const revoke = async () => {
        if (!acknowledged) return setMissing(true)
        const sent = await send(() => delegationApi.revoke(grant.grantId))
        if (sent?.ok) onDone()
        else if (sent) onFailed(sent.error)
    }

    return (
        <Sheet
            open={open}
            onClose={() => !busy && onClose()}
            title={`${GRANT_LABEL[grant.grantType]} 권한을 해제할까요?`}
            description={personLabel(grant)}
            footer={
                <div className="flex flex-col gap-2">
                    <Button variant="danger" size="lg" block loading={busy} onClick={() => void revoke()}>
                        권한 해제
                    </Button>
                    <Button variant="ghost" size="lg" block disabled={busy} onClick={onClose}>
                        그대로 두기
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-4">
                <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink">
                    <li>다음 요청부터 바로 쓸 수 없어요.</li>
                    <li>계정과 본인의 운동 기록은 그대로 남아요.</li>
                    <li>다시 맡기려면 새로 초대해야 해요. 인증 앱을 잃어버린 사람도 해제한 뒤 다시 초대하면 돼요.</li>
                </ul>
                <CheckboxField
                    label="해제할 사람을 확인했어요"
                    checked={acknowledged}
                    disabled={busy}
                    error={missing ? "확인한 뒤 체크해야 해제할 수 있어요." : undefined}
                    onChange={(checked) => {
                        setAcknowledged(checked)
                        setMissing(false)
                    }}
                />
            </div>
        </Sheet>
    )
}
