/**
 * Centralised Civic-Safety Design Tokens for FloodGuard Mumbai.
 * RULE: New code must use these tokens or CSS variables (--fg-*), never raw hex values.
 * Mirrors CSS custom properties in web/src/app/globals.css.
 */

export const FG_COLORS = {
  brand: {
    deepNavy: '#101F33',
    secondaryNavy: '#173B52',
    elevatedNavy: '#203D55',
    primaryTeal: '#087F8C',
    secondaryTeal: '#0B9298',
    tealHighlight: '#24A99B',
    softTeal: '#DDF3EF',
  },
  neutral: {
    background: '#F3F6F8',
    card: '#FFFFFF',
    secondarySurface: '#EAF0F4',
    border: '#DCE4EA',
    text: '#172B3A',
    secondaryText: '#55687A',
    muted: '#8998A5', // Non-essential text only (fails AA on white)
  },
  semantic: {
    success: '#16845B',
    successTint: '#E6F5EE',
    successTextOnTint: '#0F5C3F',
    warning: '#B66A13',
    warningTint: '#FDF3E3',
    warningTextOnTint: '#8A4E0A',
    danger: '#C44747',
    dangerTint: '#FBECEC',
    dangerTextOnTint: '#992F2F',
    info: '#276C9B',
    infoTint: '#E8F2F9',
    infoTextOnTint: '#1B4F73',
  },
  dark: {
    background: '#101F33',
    card: '#173B52',
    elevatedSurface: '#203D55',
    border: '#2C4E68',
    text: '#F3F6F8',
    secondaryText: '#B6C7D6',
    muted: '#8998A5',
    successTint: '#133B34',
    successTextOnTint: '#6EE7B7',
    warningTint: '#3D2B14',
    warningTextOnTint: '#FCD34D',
    dangerTint: '#421E26',
    dangerTextOnTint: '#FCA5A5',
    infoTint: '#163652',
    infoTextOnTint: '#93C5FD',
  },
  portal: {
    track: '#E9EDF3',
    citizen: '#D92626',
    citizenTint: '#FEEBEB',
    dispatch: '#1142D4',
    dispatchTint: '#EAF0FF',
    admin: '#0F766E',
    adminTint: '#E6F7F1',
  },
} as const;

/** Keep existing threshold bounds (0-24, 25-74, 75-100) unchanged; colours remapped. */
export const RISK_BANDS = {
  low: { label: 'Low', min: 0, max: 24, color: '#647789' },
  moderate: { label: 'Moderate-Elevated', min: 25, max: 74, color: '#B66A13' },
  high: { label: 'High', min: 75, max: 100, color: '#C44747' },
  portal: {
    track: '#E9EDF3',
    citizen: '#D92626',
    citizenTint: '#FEEBEB',
    dispatch: '#1142D4',
    dispatchTint: '#EAF0FF',
    admin: '#0F766E',
    adminTint: '#E6F7F1',
  },
} as const;

export const MOTION_SPRINGS = {
  button: { type: 'spring' as const, stiffness: 420, damping: 30, mass: 0.8 },
  tabPill: { type: 'spring' as const, stiffness: 420, damping: 34 },
  sheet: { type: 'spring' as const, stiffness: 360, damping: 34 },
  gauge: { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const },
  portal: {
    track: '#E9EDF3',
    citizen: '#D92626',
    citizenTint: '#FEEBEB',
    dispatch: '#1142D4',
    dispatchTint: '#EAF0FF',
    admin: '#0F766E',
    adminTint: '#E6F7F1',
  },
} as const;
