import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Plus Jakarta Sans', 'system-ui', '-apple-system', 'sans-serif'],
        serif: ['Cormorant Garamond', 'Georgia', 'serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        canvas: 'var(--bg-canvas)',
        surface: 'var(--bg-surface)',
        panel: 'var(--bg-panel)',
        panelHover: 'var(--bg-panel-hover)',
        subtle: 'var(--bg-subtle)',
        line: 'var(--border-line)',
        lineStrong: 'var(--border-strong)',
        ink: 'var(--text-primary)',
        inkMuted: 'var(--text-secondary)',
        inkFaint: 'var(--text-muted)',
        gold: {
          50: '#FBF6EA',
          100: '#F5E9CE',
          200: '#EEDAB0',
          300: '#E5C585',
          400: '#D9B166',
          500: '#C99B49',
          600: '#A67B30',
          700: '#825D20',
          800: '#5E4215',
          900: '#3D2A0D',
        },
        burnt: {
          300: '#F09A61',
          400: '#E8813E',
          500: '#D46A28',
          600: '#B55218',
          700: '#8E3E11',
          800: '#662B0B',
        },
        mocha: {
          950: '#0F0B08',
          900: '#17110D',
          850: '#1C1510',
          800: '#241A14',
          700: '#36281F',
          600: '#4F3B2D',
          500: '#6E523F',
          400: '#8E6E58',
        },
        sage: {
          300: '#8AD4AE',
          400: '#5CB88A',
          500: '#3F9B6E',
          600: '#2D7B55',
        },
      },
      boxShadow: {
        gold: '0 0 0 1px rgba(229, 197, 133, 0.28), 0 12px 36px -8px rgba(212, 106, 40, 0.22)',
        amber: '0 0 0 1px rgba(212, 106, 40, 0.4), 0 10px 30px -6px rgba(212, 106, 40, 0.3)',
        luxe: '0 24px 60px -20px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(229, 197, 133, 0.08)',
      },
      keyframes: {
        pulseDot: {
          '0%, 100%': { opacity: '1', transform: 'scale(1)' },
          '50%': { opacity: '0.4', transform: 'scale(0.82)' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        floatSlow: {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-6px)' },
        },
        marquee: {
          '0%': { transform: 'translateX(0%)' },
          '100%': { transform: 'translateX(-50%)' },
        },
      },
      animation: {
        pulseDot: 'pulseDot 1.9s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        slideUp: 'slideUp 0.26s ease-out forwards',
        floatSlow: 'floatSlow 5.5s ease-in-out infinite',
        marquee: 'marquee 42s linear infinite',
      },
    },
  },
  plugins: [],
} satisfies Config;
