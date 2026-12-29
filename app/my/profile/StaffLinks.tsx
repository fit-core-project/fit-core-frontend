"use client"

import { useEffect, useSyncExternalStore } from "react"
import { useRealAccount, type RealAccount } from "@/hooks/useRealAccount"
import type { GrantType } from "@/lib/api/staff/delegationAccessApi"
import { askOwnGrants, ownGrants, subscribeOwnGrants } from "@/lib/api/staff/ownGrants"
import { staffOptions } from "@/lib/api/staff/staffClient"
import LinkPanel, { type PanelLink } from "./LinkPanel"

const STAFF_SCREENS: readonly (PanelLink & { grant: GrantType })[] = [
    { grant: "RESEARCHER", href: "/research", label: "연구 환경", hint: "분석에 동의한 회원의 주간 집계를 볼 수 있어요." },
    { grant: "OPERATOR", href: "/operations", label: "운영 화면", hint: "소유자가 맡긴 운영 업무를 할 수 있어요." },
]

/**
 * The screens this account was invited to. Only its own grants count (role.md, section 4), so the owner and older admins
 * see nothing here without one. A grant whose second factor has run out keeps its link: the screen behind it asks for the
 * code. Everybody else sees nothing, also while loading or after a failure, because most members never had a grant.
 */
export default function StaffLinks() {
    const account = useRealAccount()
    if (!account || !staffOptions.enabled) return null
    return <GrantedLinks {...account} />
}

function GrantedLinks({ accountId, login }: RealAccount) {
    const grants = useSyncExternalStore(subscribeOwnGrants, () => ownGrants(login), () => null)

    useEffect(() => {
        void askOwnGrants(accountId, login)
    }, [accountId, login])

    const links = STAFF_SCREENS.filter(({ grant }) => grants?.includes(grant))
    return links.length > 0 ? <LinkPanel title="맡은 업무" links={links} /> : null
}
