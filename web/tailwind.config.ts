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
          navy: '#102A43',
          teal: '#176B70',
          tealLight: '#2B8586',
          amber: '#D69A35',
          coral: '#C65B50',
          mist: '#F3F6F8',
          surface: '#FFFFFF',
          ink: '#172B3A',
          muted: '#627586',
          border: '#DCE4E9',
          unknown: '#7C8995',
          sim: '#6D28D9',
        },
        flood: {
          safe: '#176B70',
          caution: '#D69A35',
          deep: '#D97706',
          critical: '#C65B50',
        },
      },
    },
  },
  plugins: [],
};
export default config;
