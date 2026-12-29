import type { Metadata } from "next"
import PasswordResetScreen from "./PasswordResetScreen"

export const metadata: Metadata = { title: "비밀번호 다시 정하기 | Fit Core", robots: { index: false } }

export default function PasswordResetPage() {
    return <PasswordResetScreen />
}
