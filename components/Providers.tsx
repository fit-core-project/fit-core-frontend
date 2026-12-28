"use client" // 여기서만 클라이언트 모드 사용

import { AppInstallProvider } from "@/components/AppInstall"
import AuthProvider from "@/components/AuthProvider"
import QueryProvider from "@/components/QueryProvider"

export default function Providers({ children }: { children: React.ReactNode }) {
    return (
        <AppInstallProvider>
            <AuthProvider>
                <QueryProvider>{children}</QueryProvider>
            </AuthProvider>
        </AppInstallProvider>
    )
}
