import type { MetadataRoute } from "next"
import { appName } from "@/utils/appName"

export default function manifest(): MetadataRoute.Manifest {
    return {
        id: "/",
        name: appName,
        short_name: appName,
        description: "내 운동 루틴과 식단을 기록하고 변화를 확인해요.",
        lang: "ko",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#ffffff",
        icons: [
            { src: "/icons/fit-core-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icons/fit-core-512.png", sizes: "512x512", type: "image/png" },
            { src: "/icons/fit-core-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
    }
}
