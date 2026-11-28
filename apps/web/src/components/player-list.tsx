import { Badge, IconButton, cn } from '@party/ui';
import { useTranslation } from 'react-i18next';

import { useSession } from '../net/session-provider';
import type { Player } from '../state/game-store';

/**
 * Player roster with per-player facilitator actions.
 *
 * Actions are real intents (kick / mute / ban), not local state, so what the host sees is what the
 * server did. The list is ordered by seat, which is stable for the whole room lifetime — chips do
 * not jump around while people join.
 */
export function PlayerList({ players, selfId }: { players: Player[]; selfId: string | null }) {
  const { t } = useTranslation();
  const session = useSession();

  const ordered = [...players].sort((a, b) => a.seat - b.seat);

  return (
    <ul className="flex flex-col gap-1.5" aria-label={t('host.playersTitle')}>
      {ordered.map((player) => {
        const isSelf = player.id === selfId;
        return (
          <li
            key={player.id}
            className={cn(
              'flex items-center gap-2 rounded-md border px-3 py-2',
              player.connected ? 'border-border bg-surface' : 'border-border bg-surface-sunken',
            )}
          >
            <span className="font-mono text-label tabular-nums text-text-muted" aria-hidden="true">
              {player.seat}
            </span>
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-label font-semibold',
                !player.connected && 'text-text-muted',
              )}
            >
              {player.name}
              {isSelf ? (
                <span className="ml-1.5 font-normal text-brand-ink">({t('lobby.you')})</span>
              ) : null}
            </span>
            {player.isFacilitator ? (
              <Badge tone="brand" size="sm">
                {t('host.facilitator')}
              </Badge>
            ) : null}
            {!player.connected ? (
              <Badge tone="neutral" size="sm">
                {t('host.offline')}
              </Badge>
            ) : null}
            {!isSelf ? (
              <span className="flex shrink-0 items-center gap-1">
                <IconButton
                  aria-label={t('host.kickName', { name: player.name })}
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void session.intent('player.kick', { playerId: player.id });
                  }}
                >
                  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                    <path d="M4.3 2.3a1 1 0 0 0-1.4 1.4L6.6 8l-3.7 3.7a1 1 0 1 0 1.4 1.4L8 9.4l3.7 3.7a1 1 0 0 0 1.4-1.4L9.4 8l3.7-3.7a1 1 0 0 0-1.4-1.4L8 6.6 4.3 2.3Z" />
                  </svg>
                </IconButton>
                <IconButton
                  aria-label={t('host.banName', { name: player.name })}
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    void session.intent('player.ban', { playerId: player.id, banned: true });
                  }}
                >
                  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                    <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM3.5 8a4.5 4.5 0 0 1 7-3.7L4.3 10.5A4.5 4.5 0 0 1 3.5 8Zm4.5 4.5a4.5 4.5 0 0 1-2.5-.8l6.2-6.2A4.5 4.5 0 0 1 8 12.5Z" />
                  </svg>
                </IconButton>
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
