import type { Metadata } from "next"
import InviteScreen from "./InviteScreen"

export const metadata: Metadata = { title: "초대 받기 | Fit Core", robots: { index: false } }

export default function InvitePage() {
    return <InviteScreen />
}
