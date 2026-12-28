"use client"

import { useState, type FormEvent } from "react"
import { Button, Surface, TextField } from "@/components/ui"
import { useFocusTarget } from "../_lib/accessSession"
import { AUDIT_ACTIONS, type AuditFilter } from "../_lib/trainerAdminApi"
import { AUDIT_ACTION_LABEL, EMPTY_AUDIT_FILTER, buildAuditFilter, toOptions, type AuditFilterDraft } from "../_lib/trainerAdminModel"
import AuditLogList from "./AuditLogList"
import { SelectField } from "./parts"

/** No date fields: the backend ignores a date range, and a filter that does nothing would hide that entries are missing. */
export default function AuditPanel() {
    const [draft, setDraft] = useState<AuditFilterDraft>(EMPTY_AUDIT_FILTER)
    const [targetError, setTargetError] = useState<string>()
    const [applied, setApplied] = useState<{ id: number; filter: AuditFilter }>({ id: 0, filter: {} })
    const [resultsRef, focusResults] = useFocusTarget<HTMLHeadingElement>()

    const edit = (patch: Partial<AuditFilterDraft>) => {
        setDraft((previous) => ({ ...previous, ...patch }))
        setTargetError(undefined)
    }

    const apply = (filter: AuditFilter) => setApplied((previous) => ({ id: previous.id + 1, filter }))

    const submit = (event: FormEvent) => {
        event.preventDefault()
        const result = buildAuditFilter(draft)
        if ("error" in result) {
            setTargetError(result.error)
            return
        }
        apply(result.filter)
        focusResults()
    }

    return (
        <div className="flex flex-col gap-6">
            <Surface tone="sunken">
                <form onSubmit={submit} noValidate aria-label="관리 이력 필터" className="flex flex-col gap-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <SelectField
                            label="작업"
                            value={draft.action}
                            options={toOptions(AUDIT_ACTIONS, AUDIT_ACTION_LABEL)}
                            emptyLabel="전체"
                            onChange={(action) => edit({ action })}
                        />
                        <TextField
                            label="대상 계정 ID"
                            optional
                            hint="계정 ID 전체를 입력하세요. 신청 승인과 거절도 신청한 계정 ID로 찾을 수 있어요."
                            value={draft.targetId}
                            error={targetError}
                            maxLength={64}
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            onChange={(event) => edit({ targetId: event.target.value })}
                        />
                    </div>
                    <div className="flex gap-2">
                        <Button type="submit" variant="primary">
                            조회
                        </Button>
                        <Button
                            variant="ghost"
                            onClick={() => {
                                edit(EMPTY_AUDIT_FILTER)
                                apply({})
                            }}
                        >
                            초기화
                        </Button>
                    </div>
                </form>
            </Surface>

            <section className="flex flex-col gap-3">
                <h2 ref={resultsRef} tabIndex={-1} className="text-title-sm font-bold text-ink">
                    관리 이력
                </h2>
                <p className="text-body-sm text-ink-2">이력은 읽기만 할 수 있어요. 고치거나 지울 수 없어요.</p>
                <AuditLogList key={applied.id} filter={applied.filter} />
            </section>
        </div>
    )
}
