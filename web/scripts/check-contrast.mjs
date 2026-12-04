/**
 * WCAG AA Contrast Checker for FloodGuard Mumbai Design Tokens.
 * Run: npm --prefix web run check:contrast
 */

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const [rs, gs, bs] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const PAIRS = [
  // Light mode
  { name: 'Light: Body text on Card', fg: '#172B3A', bg: '#FFFFFF', min: 4.5 },
  { name: 'Light: Body text on Background', fg: '#172B3A', bg: '#F3F6F8', min: 4.5 },
  { name: 'Light: Body text on Secondary Surface', fg: '#172B3A', bg: '#EAF0F4', min: 4.5 },
  { name: 'Light: Secondary text on Card', fg: '#55687A', bg: '#FFFFFF', min: 4.5 },
  { name: 'Light: Secondary text on Background', fg: '#55687A', bg: '#F3F6F8', min: 4.5 },
  { name: 'Light: White on Primary Teal', fg: '#FFFFFF', bg: '#087F8C', min: 4.5 },
  { name: 'Light: White on Deep Navy', fg: '#FFFFFF', bg: '#101F33', min: 4.5 },
  { name: 'Light: Success text-on-tint', fg: '#0F5C3F', bg: '#E6F5EE', min: 4.5 },
  { name: 'Light: Warning text-on-tint', fg: '#8A4E0A', bg: '#FDF3E3', min: 4.5 },
  { name: 'Light: Danger text-on-tint', fg: '#992F2F', bg: '#FBECEC', min: 4.5 },
  { name: 'Light: Info text-on-tint', fg: '#1B4F73', bg: '#E8F2F9', min: 4.5 },
  { name: 'Light: Muted #8998A5 on White (non-essential only)', fg: '#8998A5', bg: '#FFFFFF', min: 0, advisory: true },

  // Dark mode
  { name: 'Dark: Body text on Deep Navy', fg: '#F3F6F8', bg: '#101F33', min: 4.5 },
  { name: 'Dark: Body text on Secondary Navy Card', fg: '#F3F6F8', bg: '#173B52', min: 4.5 },
  { name: 'Dark: Body text on Elevated Navy', fg: '#F3F6F8', bg: '#203D55', min: 4.5 },
  { name: 'Dark: Secondary text on Secondary Navy Card', fg: '#B6C7D6', bg: '#173B52', min: 4.5 },
  { name: 'Dark: Secondary text on Deep Navy', fg: '#B6C7D6', bg: '#101F33', min: 4.5 },
  { name: 'Dark: Success text-on-tint', fg: '#6EE7B7', bg: '#133B34', min: 4.5 },
  { name: 'Dark: Warning text-on-tint', fg: '#FCD34D', bg: '#3D2B14', min: 4.5 },
  { name: 'Dark: Danger text-on-tint', fg: '#FCA5A5', bg: '#421E26', min: 4.5 },
  { name: 'Dark: Info text-on-tint', fg: '#93C5FD', bg: '#163652', min: 4.5 },
];

let failed = 0;
console.log('Pair | FG | BG | Ratio | Min | Status');
console.log('---|---|---|---|---|---');
for (const p of PAIRS) {
  const ratio = contrastRatio(p.fg, p.bg);
  const pass = p.advisory ? true : ratio >= p.min;
  if (!pass) failed += 1;
  const status = p.advisory
    ? `INFO (${ratio.toFixed(2)}:1, non-essential only)`
    : pass
      ? 'PASS'
      : 'FAIL';
  console.log(`${p.name} | ${p.fg} | ${p.bg} | ${ratio.toFixed(2)}:1 | ${p.min}:1 | ${status}`);
}

if (failed > 0) {
  console.error(`\nContrast check failed: ${failed} pair(s) below WCAG AA threshold.`);
  process.exit(1);
}
console.log('\nAll required WCAG AA contrast pairs passed.');
