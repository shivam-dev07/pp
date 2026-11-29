import { Badge } from '@party/ui';

import { degradationMessage, useServerStatus } from '../net/server-status.js';

/**
 * A warning strip shown to the host when the server is running degraded (P10).
 *
 * Placed on the host screen rather than the player's because a player cannot act on it: the person who
 * can decide "we should restart this before people arrive" is the facilitator. It renders nothing in
 * the normal case, so it costs the happy path one null.
 */
export function DegradationNotice() {
  const { reason, checked } = useServerStatus();
  const message = degradationMessage(reason);
  // Render nothing while the first probe is in flight, and nothing if the server is healthy.
  if (!checked || !message) return null;

  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-[var(--radius-md)] border border-[var(--warning)] bg-[var(--warning-soft)] px-4 py-3 text-sm"
    >
      <Badge tone="warning" size="sm">
        Degraded
      </Badge>
      <p className="text-text-muted">{message}</p>
    </div>
  );
}
