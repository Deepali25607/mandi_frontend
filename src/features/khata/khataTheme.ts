/**
 * Palette for the Khata (Parties) screens, aligned to the app's MUI theme so the
 * ledger matches the rest of the ERP instead of looking like a separate app.
 * Values mirror the default theme in src/theme/theme.ts + DEFAULT_APPEARANCE
 * (green primary, amber accent, semantic success/error, app surfaces & text).
 *
 * Note: these are the DEFAULT-theme values. If an org re-skins the app via
 * Appearance (custom primary/secondary), the Khata header/FAB won't follow those
 * custom colours — they'd need to read the live theme. Easy to upgrade later.
 */
export const KHATA = {
  blue: '#1f8a4c',       // header / primary (was Khatabook blue)
  blueDark: '#176e3c',   // primary dark
  tabAccent: '#f0a500',  // active-tab underline — app secondary amber
  red: '#e23b3b',        // "you will get" (owed to you) — app error
  redSoft: '#fdecec',
  redPill: '#fdecec',
  green: '#2e9e5b',      // "you will give" — app success
  greenSoft: '#eef7f1',
  magenta: '#1f8a4c',    // FAB — app primary green (was magenta)
  bg: '#f4f6f5',         // app background.default
  surface: '#ffffff',    // app paper
  border: '#e8ebe9',     // app divider
  text: '#1c2522',       // app text.primary
  muted: '#5d6b66',      // app text.secondary
  link: '#1f8a4c',       // app primary
  avatarBg: '#e7f1ea',   // light primary tint
  reportStrip: '#eef6f1',
  reminderStrip: '#eef6f1',
  sheetHandle: '#d1d5db',
} as const;

/** Phone-sized column: the layout stays a faithful mobile design on wide screens. */
export const KHATA_MAX_WIDTH = 480;
