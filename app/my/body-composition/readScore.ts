import { validateExtraRange } from "./bodyCompositionValidation"

// Only isolated printed digits on light paper are supported. Nothing leaves the browser.
// Split at blank columns and normalize each glyph to the same small binary grid.
function glyphs(image: ImageData): Uint8Array[] {
    const { width, height, data } = image
    const pixels = new Uint8Array(width * height)
    let dark = 255
    let light = 0
    for (let i = 0; i < pixels.length; i++) {
        const j = i * 4
        const value = Math.round((data[j] + data[j + 1] * 2 + data[j + 2]) / 4)
        pixels[i] = value
        dark = Math.min(dark, value)
        light = Math.max(light, value)
    }
    if (light - dark < 60) return []
    const threshold = dark + (light - dark) * 0.52
    const result: Uint8Array[] = []
    let left = -1, top = height, bottom = 0
    for (let x = 0; x <= width; x++) {
        let ink = false
        for (let y = 0; x < width && y < height; y++) {
            if (pixels[y * width + x] >= threshold) continue
            ink = true
            top = Math.min(top, y)
            bottom = Math.max(bottom, y)
        }
        if (ink && left < 0) left = x
        if (ink || left < 0) continue
        const w = x - left, h = bottom - top + 1
        if (h < 12 || w < 2 || w > h || result.length >= 3) return []
        const grid = new Uint8Array(20 * 28)
        for (let row = 0; row < 28; row++) {
            const offset = (top + Math.floor((row + 0.5) * h / 28)) * width
            for (let col = 0; col < 20; col++) {
                grid[row * 20 + col] = Number(pixels[offset + left + Math.floor((col + 0.5) * w / 20)] < threshold)
            }
        }
        result.push(grid)
        left = -1
        top = height
        bottom = 0
    }
    return result
}

function printSamples() {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 88
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    if (!ctx) return []
    const samples: { digit: number; grid: Uint8Array }[] = []
    for (const font of ["Arial", "sans-serif", "monospace", "serif"]) {
        for (const weight of [400, 700]) {
            ctx.font = weight + " 72px " + font
            for (let digit = 0; digit < 10; digit++) {
                ctx.fillStyle = "white"
                ctx.fillRect(0, 0, 88, 88)
                ctx.fillStyle = "black"
                ctx.fillText(String(digit), 8, 72)
                const [grid] = glyphs(ctx.getImageData(0, 0, 88, 88))
                if (grid) samples.push({ digit, grid })
            }
        }
    }
    return samples
}

export function readScore(image: ImageData): number | null {
    const grids = glyphs(image)
    if (!grids.length) return null
    const samples = printSamples()
    let result = ""
    for (const grid of grids) {
        const distances = Array<number>(10).fill(Infinity)
        for (const sample of samples) {
            let difference = 0
            for (let i = 0; i < grid.length; i++) difference += grid[i] ^ sample.grid[i]
            distances[sample.digit] = Math.min(distances[sample.digit], difference / grid.length)
        }
        const [best, next] = [...distances].sort((a, b) => a - b)
        if (best > 0.16 || next - best < 0.04) return null
        result += distances.indexOf(best)
    }
    if (result.startsWith("0") || validateExtraRange("inBodyScore", Number(result))) return null
    return Number(result)
}
