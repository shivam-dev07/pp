export type ClassValue = string | false | null | undefined;

/** Minimal class joiner; the full cn() with tailwind-merge arrives with the design system (P2). */
export function cx(...classes: ClassValue[]): string {
  return classes.filter(Boolean).join(' ');
}

export const UI_PACKAGE_VERSION = '0.1.0';
