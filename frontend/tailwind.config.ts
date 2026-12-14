import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './lib/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        paper: 'var(--paper)',
        card: 'var(--card)',
        ink: 'var(--ink)',
        'ink-soft': 'var(--ink-soft)',
        yellow: 'var(--yellow)',
        blue: 'var(--blue)',
        'blue-text': 'var(--blue-text)',
        red: 'var(--red)',
        'red-text': 'var(--red-text)',
        green: 'var(--green)',
        orange: 'var(--orange)',
        tape: 'var(--tape)',
        kraft: 'var(--kraft)',
        'ink-accent': '#111111',
      },
      fontFamily: {
        sans: ['var(--font-space-grotesk)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-jetbrains-mono)', 'monospace'],
      },
      fontSize: {
        display: ['56px', { lineHeight: '60px', letterSpacing: '-0.02em', fontWeight: '700' }],
        h1: ['40px', { lineHeight: '44px', letterSpacing: '-0.02em', fontWeight: '700' }],
        h2: ['28px', { lineHeight: '34px', letterSpacing: '-0.02em', fontWeight: '700' }],
        h3: ['20px', { lineHeight: '26px', letterSpacing: '-0.01em', fontWeight: '700' }],
        body: ['16px', { lineHeight: '24px', fontWeight: '400' }],
        small: ['14px', { lineHeight: '20px', fontWeight: '400' }],
        'mono-lg': ['32px', { lineHeight: '36px', fontWeight: '500' }],
        mono: ['14px', { lineHeight: '20px', fontWeight: '500' }],
        label: ['12px', { lineHeight: '16px', letterSpacing: '0.08em', fontWeight: '700' }],
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
        none: 'none',
      },
      borderWidth: {
        '3': '3px',
      },
      spacing: {
        '4': '4px',
        '8': '8px',
        '12': '12px',
        '16': '16px',
        '24': '24px',
        '32': '32px',
        '48': '48px',
        '64': '64px',
      },
      screens: {
        sm: '480px',
        md: '768px',
        lg: '1024px',
        xl: '1280px',
      },
      zIndex: {
        base: '0',
        card: '10',
        sticky: '20',
        drawer: '40',
        modal: '50',
        toast: '60',
      },
    },
  },
  plugins: [],
};

export default config;
