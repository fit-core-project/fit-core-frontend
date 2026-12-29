"use client"

import AccessGate from "../accounts/_components/AccessGate"
import { OperationsTodos } from "../accounts/_components/OperationsPanel"
import { useAccess } from "../accounts/_lib/accessSession"

/** The first thing on the admin home. Asks for nothing until the server has confirmed the admin role. */
export default function AdminToday() {
    return (
        <section aria-labelledby="admin-today" className="flex flex-col gap-3">
            <h2 id="admin-today" className="text-title-sm font-bold text-ink">
                지금 확인할 일
            </h2>
            <AccessGate requireAdmin>
                <Today />
            </AccessGate>
        </section>
    )
}

/** The list is made from the operations metrics, which the server refuses to an ordinary admin. */
function Today() {
    const { access } = useAccess()
    if (access.owner) return <OperationsTodos />
    return <p className="text-body-sm text-ink-2">확인할 일은 소유자에게만 나와요. 회원과 트레이너는 관리 메뉴에서 바로 확인할 수 있어요.</p>
}
