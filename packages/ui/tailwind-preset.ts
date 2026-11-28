/**
 * Tailwind preset for the party platform design system.
 *
 * P2 replaces the token values below with the generated design system and wires them to CSS
 * variables so a tenant theme can override them at runtime.
 */
import type { Config } from 'tailwindcss';

const preset: Omit<Config, 'content'> = {
  theme: {
    extend: {},
  },
  plugins: [],
};

export default preset;
