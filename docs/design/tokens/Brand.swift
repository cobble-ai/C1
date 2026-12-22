// Cobble design tokens. Generated from tokens.json. Don't edit by hand.
import SwiftUI

enum Brand {
    static let bg = Color(dark: 0x121110, light: 0xF5F4F1)
    static let surface1 = Color(dark: 0x1A1817, light: 0xFFFFFF)
    static let surface2 = Color(dark: 0x232120, light: 0xECEAE6)
    static let line = Color(dark: 0x2E2B29, light: 0xD9D6D1)
    static let text = Color(dark: 0xF3EFEA, light: 0x171514)
    static let textMuted = Color(dark: 0xA39E98, light: 0x625C57)
    static let accent = Color(dark: 0xF65A24, light: 0xF65A24)
    static let accentText = Color(dark: 0xF65A24, light: 0xB8410F)
    static let onAccent = Color(dark: 0x121110, light: 0x171514)
    static let danger = Color(dark: 0xF0646A, light: 0xC62F36)
    static let onDanger = Color(dark: 0x121110, light: 0xFFFFFF)
    static let bone = Color(dark: 0xEAE0CC, light: 0xEAE0CC)
    static let ink = Color(dark: 0x2A1206, light: 0x2A1206)
    static let footageBg = Color(dark: 0x000000, light: 0x000000)
    static let ditherDot = Color(dark: 0xF65A24, light: 0xE4521D)

    enum Font {
        static let display = "Nunito"   // weight 900, tracking -0.03em
        static let ui = "Geist"
        static let mono = "Geist Mono"
    }
    enum Space { static let s0: CGFloat = 4; static let s1: CGFloat = 8; static let s2: CGFloat = 12; static let s3: CGFloat = 16; static let s4: CGFloat = 20; static let s5: CGFloat = 24; static let s6: CGFloat = 32; static let s7: CGFloat = 48; static let s8: CGFloat = 64; static let s9: CGFloat = 96; static let s10: CGFloat = 128; }
    enum Radius { static let s: CGFloat = 8; static let m: CGFloat = 12; static let l: CGFloat = 14; static let xl: CGFloat = 20; static let x2l: CGFloat = 28; }
    enum Duration { static let instant: Double = 0.1; static let fast: Double = 0.18; static let base: Double = 0.24; static let slow: Double = 0.36; static let stageMin: Double = 0.6; static let stageMax: Double = 1.2; }
    static let snap = Animation.timingCurve(0.2, 0.8, 0.2, 1, duration: Duration.base)
    static let exit = Animation.timingCurve(0.4, 0, 1, 1, duration: Duration.base * 0.7)
}

extension Color {
    /// A colour that follows the system appearance.
    init(dark: UInt32, light: UInt32) {
        self.init(UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((hex >> 16) & 0xFF) / 255,
                           green: CGFloat((hex >> 8) & 0xFF) / 255,
                           blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
        })
    }
}
