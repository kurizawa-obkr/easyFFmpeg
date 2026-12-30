/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      screens: {
        sm: '848px',
      },
      fontFamily: {
        sans: [
          'Sarasa UI SC',
          'Segoe UI',
          'Microsoft YaHei',
          'sans-serif',
        ],
        mono: [
          'Sarasa Fixed SC',
          'ui-monospace',
          'SFMono-Regular',
          'Consolas',
          'monospace',
        ],
      },
      boxShadow: {
        card: 'var(--shadow-soft)',
        soft: 'var(--shadow-soft)',
        lift: 'var(--shadow-lift)',
        press: 'var(--shadow-press)',
        avatar: 'var(--shadow-avatar)',
      },
    },
  },
  plugins: [],
};
