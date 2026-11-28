export type ClassValue = string | false | null | undefined;

/** Joins class names, dropping falsy entries. */
export function cx(...classes: ClassValue[]): string {
  return classes.filter(Boolean).join(' ');
}

/**
 * Tailwind-safe join used by every component. Later classes win by source order, so callers append
 * their overrides last.
 */
export function cn(...classes: ClassValue[]): string {
  return cx(...classes);
}
