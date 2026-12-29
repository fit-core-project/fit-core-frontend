"use client"

import { useCallback, useState } from "react"
import { useFocusTarget, useRemote } from "../_lib/accessSession"
import { auditActionLabel } from "../_lib/consoleModel"
import type { AuditFilter } from "../_lib/trainerAdminApi"
import trainerAdminApi from "../_lib/trainerAdminClient"
import {
    AUDIT_ACTION_LABEL,
    REASON_LABEL,
    formatDateTime,
    labelOf,
    stateLabel,
} from "../_lib/trainerAdminModel"
import { Facts, PagedList, RemoteSection } from "./parts"

/** Read-only: there is no endpoint to edit or delete an entry. Remount (key) to apply another filter. */
export default function AuditLogList({ filter }: { filter: AuditFilter }) {
    const [page, setPage] = useState(0)
    const load = useCallback((signal: AbortSignal) => trainerAdminApi.listAuditLogs(filter, page, signal), [filter, page])
    const { remote, reload } = useRemote(load)
    const [listRef, focusList] = useFocusTarget<HTMLDivElement>()

    return (
        <div ref={listRef} tabIndex={-1} role="group" aria-label="관리 이력 목록">
            <RemoteSection remote={remote} label="관리 이력" onRetry={reload}>
                {(data) => (
                    <PagedList
                        data={data}
                        label="관리 이력"
                        emptyTitle="관리 이력이 없어요"
                        emptyBody="조건을 바꿔 보세요."
                        itemKey={(log) => log.auditId}
                        onPage={(next) => {
                            setPage(next)
                            focusList()
                        }}
                    >
                        {(log) => (
                            <div className="flex flex-col gap-3">
                                <h3 className="break-words text-body font-bold text-ink">
                                    {log.unknownAction ? auditActionLabel(log.unknownAction) : labelOf(AUDIT_ACTION_LABEL, log.action)}
                                </h3>
                                <Facts
                                    items={[
                                        ["시각", formatDateTime(log.createdAt)],
                                        ["대상 계정 ID", log.targetId ?? "탈퇴 또는 삭제됨"],
                                        ["처리한 관리자 ID", log.actorId ?? "시스템 또는 삭제된 계정"],
                                        ["변경", `${stateLabel(log.beforeState)} → ${stateLabel(log.afterState)}`],
                                        ["사유", labelOf(REASON_LABEL, log.reasonCode)],
                                    ]}
                                />
                            </div>
                        )}
                    </PagedList>
                )}
            </RemoteSection>
        </div>
    )
}
