/**
 * Defaults the admin starts a new tenant from (P9).
 *
 * These are product defaults, not UI chrome, so they live in the design package rather than in the
 * admin screen that happens to show them first. Keeping them here satisfies the one rule the token
 * check enforces -- a raw colour exists in exactly one layer -- while still letting the branding screen
 * offer a sensible starting point that cannot drift from what the tokens say.
 */

/** The palette a tenant gets before anyone touches the colour pickers. */
export const TENANT_DEFAULT_COLORS = {
  primary: '#4f46e5',
  accent: '#f59e0b',
  background: '#0f172a',
} as const;
