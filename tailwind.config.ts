import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    container: {
      center: true,
      padding: "1rem",
      screens: { "2xl": "1280px" },
    },
    extend: {
      fontSize: {
        xs: ["calc(0.75rem - 1pt)", { lineHeight: "1rem" }],
        sm: ["calc(0.875rem - 1pt)", { lineHeight: "1.25rem" }],
        base: ["16px", { lineHeight: "1.5rem" }],
        lg: ["calc(1.125rem - 1pt)", { lineHeight: "1.75rem" }],
        xl: ["calc(1.25rem - 1pt)", { lineHeight: "1.75rem" }],
        "2xl": ["calc(1.5rem - 1pt)", { lineHeight: "2rem" }],
        "3xl": ["calc(1.875rem - 1pt)", { lineHeight: "2.25rem" }],
        "4xl": ["calc(2.25rem - 1pt)", { lineHeight: "2.5rem" }],
        "5xl": ["calc(3rem - 1pt)", { lineHeight: "1" }],
        "6xl": ["calc(3.75rem - 1pt)", { lineHeight: "1" }],
        "7xl": ["calc(4.5rem - 1pt)", { lineHeight: "1" }],
        "8xl": ["calc(6rem - 1pt)", { lineHeight: "1" }],
        "9xl": ["calc(8rem - 1pt)", { lineHeight: "1" }],
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        gold: "hsl(var(--gold))",
      },
      boxShadow: {
        sm: "var(--shadow-soft)",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', "system-ui", "sans-serif"],
        serif: ['"Noto Serif"', "Georgia", "serif"],
      },
    },
  },
  plugins: [animate],
} satisfies Config;
