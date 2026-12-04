import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'Plus Jakarta Sans', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        urban: {
          navy: '#101F33',
          teal: '#087F8C',
          tealLight: '#0B9298',
          amber: '#B66A13',
          coral: '#C44747',
          mist: '#F3F6F8',
          surface: '#FFFFFF',
          ink: '#172B3A',
          muted: '#647789',
          border: '#DCE4EA',
          unknown: '#647789',
          sim: '#276C9B',
        },
        flood: {
          safe: '#087F8C',
          caution: '#B66A13',
          deep: '#B66A13',
          critical: '#C44747',
        },
      },
    },
  },
  plugins: [],
};
export default config;
