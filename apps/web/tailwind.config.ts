import preset from '@party/ui/tailwind-preset';
import type { Config } from 'tailwindcss';

const config: Config = {
  ...preset,
  // `@party/ui` ships compiled JS, so its class names must be scanned by path.
  content: ['./index.html', './src/**/*.{ts,tsx}', '../../packages/ui/src/**/*.{ts,tsx}'],
};

export default config;
