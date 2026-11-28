import {
  AnswerButton,
  Badge,
  Button,
  Card,
  ConnectionBanner,
  ControllerShell,
  CountdownBar,
  CountdownRing,
  DEFAULT_TENANT,
  EmptyState,
  HostStage,
  IconButton,
  Input,
  Leaderboard,
  Modal,
  PlayerChips,
  ProgressSteps,
  QRCard,
  SAMPLE_TENANTS,
  ScoreboardPanel,
  SkeletonText,
  WaitingScreen,
  applyTenantTheme,
  resolveTenantTheme,
  useToast,
  type AnswerSlot,
  type ConnectionState,
  type LeaderboardEntry,
  type TenantTheme,
} from '@party/ui';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * `/styleguide` — the living design system (P2 task 6).
 *
 * Shows every component in light and dark, and with two sample tenant themes so the theme layer is
 * exercised rather than assumed. axe runs against this route in P12.
 */

const ANSWERS: { slot: AnswerSlot; label: string }[] = [
  { slot: 'a', label: 'Mumbai' },
  { slot: 'b', label: 'Bengaluru' },
  { slot: 'c', label: 'Chennai' },
  { slot: 'd', label: 'Kolkata' },
];

const LEADERBOARD: LeaderboardEntry[] = [
  { id: '1', name: 'Rahul Sharma', score: 1840, rank: 1, delta: 2, isSelf: true },
  { id: '2', name: 'Priya Nair', score: 1810, rank: 2, delta: -1 },
  { id: '3', name: 'Aditya Verma', score: 1720, rank: 3, delta: 1 },
  { id: '4', name: 'राहुल मेहरा', score: 1690, rank: 4 },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-border pt-8">
      <h2 className="text-h2 font-bold">{title}</h2>
      {children}
    </section>
  );
}

function Row({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    <div className="flex flex-col gap-2">
      {label ? <p className="text-label font-semibold text-text-muted uppercase">{label}</p> : null}
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

export function StyleguidePage() {
  const { t } = useTranslation();
  const [dark, setDark] = useState(false);
  const [tenant, setTenant] = useState<TenantTheme>(SAMPLE_TENANTS[0] ?? DEFAULT_TENANT);
  const [modalOpen, setModalOpen] = useState(false);
  const toast = useToast();

  // Theme + mode are applied to the real document so screenshots reflect production exactly.
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    applyTenantTheme(tenant, dark ? 'dark' : 'light');
  }, [dark, tenant]);

  const resolved = resolveTenantTheme(tenant, dark ? 'dark' : 'light');

  return (
    <div className="min-h-dvh bg-bg text-text">
      <header className="sticky top-0 z-30 border-b border-border bg-surface/95 px-4 py-3 backdrop-blur sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-h2 font-bold">{t('styleguide.title')}</h1>
            <p className="text-label text-text-muted">{t('styleguide.subtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label={t('styleguide.tenant')} className="flex gap-1">
              {SAMPLE_TENANTS.map((option) => (
                <Button
                  key={option.slug}
                  size="sm"
                  variant={tenant.slug === option.slug ? 'primary' : 'secondary'}
                  onClick={() => {
                    setTenant(option);
                  }}
                  aria-pressed={tenant.slug === option.slug}
                >
                  {option.name}
                </Button>
              ))}
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setDark((d) => !d);
              }}
              aria-pressed={dark}
            >
              {dark ? t('styleguide.light') : t('styleguide.dark')}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-8 sm:px-8">
        <Section title={t('styleguide.sections.theme')}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries(resolved).map(([key, value]) =>
              typeof value === 'string' ? (
                <div key={key} className="rounded-md border border-border p-3">
                  <p className="font-mono text-[11px] text-text-muted">{key}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span
                      className="size-6 rounded-sm border border-border"
                      style={{ backgroundColor: value }}
                      aria-hidden="true"
                    />
                    <span className="font-mono text-[11px]">{value}</span>
                  </div>
                </div>
              ) : null,
            )}
          </div>
          <p className="text-label text-text-muted">
            A yellow or white tenant colour is darkened until white text passes 4.5:1 — see
            <span className="font-mono"> resolveTenantTheme</span>.
          </p>
        </Section>

        <Section title={t('styleguide.sections.buttons')}>
          <Row label="Variants">
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
            <Button variant="success">Success</Button>
          </Row>
          <Row label="Sizes">
            <Button size="sm">Small</Button>
            <Button size="md">Medium</Button>
            <Button size="lg">Large</Button>
            <Button size="xl">Extra large</Button>
          </Row>
          <Row label="States">
            <Button>Default</Button>
            <Button loading>Loading</Button>
            <Button disabled>Disabled</Button>
            <IconButton aria-label="Settings">
              <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm6 2.5-.9-.35a5 5 0 0 0-.5-1.2l.42-.88-1.2-1.2-.87.43a5 5 0 0 0-1.2-.5L9.4 3.4H8.6l-.35.9a5 5 0 0 0-1.2.5L6.17 4.4l-1.2 1.2.43.87a5 5 0 0 0-.5 1.2L4 8.5v.8l.9.35a5 5 0 0 0 .5 1.2l-.43.87 1.2 1.2.88-.43a5 5 0 0 0 1.2.5l.35.9h.8l.35-.9a5 5 0 0 0 1.2-.5l.87.43 1.2-1.2-.42-.87a5 5 0 0 0 .5-1.2l.9-.35Z" />
              </svg>
            </IconButton>
            <IconButton aria-label="Add player" variant="solid">
              <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M7 3h2v4h4v2H9v4H7V9H3V7h4V3Z" />
              </svg>
            </IconButton>
          </Row>
        </Section>

        <Section title={t('styleguide.sections.inputs')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Room code" placeholder="ABCD" hint="4 characters" maxLength={4} />
            <Input label="Your name" defaultValue="Riya" />
            <Input label="With error" error="That code does not exist" defaultValue="ZZZZ" />
            <Input label="Disabled" disabled defaultValue="Locked" />
          </div>
        </Section>

        <Section title={t('styleguide.sections.badges')}>
          <Row>
            <Badge>Neutral</Badge>
            <Badge tone="brand">Brand</Badge>
            <Badge tone="success">Online</Badge>
            <Badge tone="warning">Slow</Badge>
            <Badge tone="danger">Offline</Badge>
            <Badge tone="accent">New</Badge>
            <Badge tone="success" icon={<span aria-hidden="true">●</span>}>
              Live
            </Badge>
          </Row>
        </Section>

        <Section title={t('styleguide.sections.answers')}>
          <p className="text-label text-text-muted">
            Each answer carries colour, a shape and a letter, so it stays readable without colour.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {ANSWERS.map((a) => (
              <AnswerButton key={a.slot} slot={a.slot} label={a.label} />
            ))}
          </div>
          <Row label="States">
            <div className="grid w-full gap-3 sm:grid-cols-2">
              <AnswerButton slot="a" label="Selected" state="selected" />
              <AnswerButton slot="b" label="Correct" state="correct" />
              <AnswerButton slot="c" label="Wrong" state="wrong" />
              <AnswerButton slot="d" label="Dimmed" state="dimmed" />
            </div>
          </Row>
          <Row label="Host view with tallies">
            <div className="grid w-full gap-3 sm:grid-cols-2">
              {ANSWERS.map((a, i) => (
                <AnswerButton
                  key={a.slot}
                  slot={a.slot}
                  label={a.label}
                  tally={[120, 88, 54, 12][i]}
                />
              ))}
            </div>
          </Row>
        </Section>

        <Section title={t('styleguide.sections.countdowns')}>
          <Row>
            <CountdownRing remaining={18} total={20} />
            <CountdownRing remaining={4} total={20} />
            <div className="min-w-[14rem] flex-1">
              <CountdownBar remaining={12} total={20} />
            </div>
          </Row>
        </Section>

        <Section title={t('styleguide.sections.leaderboard')}>
          <div className="grid gap-6 lg:grid-cols-2">
            <Leaderboard entries={LEADERBOARD} />
            <Card title="Card" description="Cards carry panels, forms and results.">
              <p className="text-body text-text-muted">
                Every surface uses the same border, radius and elevation tokens.
              </p>
            </Card>
          </div>
        </Section>

        <Section title={t('styleguide.sections.feedback')}>
          <Row label="Connection banner">
            <div className="w-full overflow-hidden rounded-md border border-border">
              {(['reconnecting', 'offline', 'degraded'] as ConnectionState[]).map((state) => (
                <ConnectionBanner
                  key={state}
                  state={state}
                  retryInSeconds={state === 'reconnecting' ? 3 : undefined}
                />
              ))}
            </div>
          </Row>
          <Row label="Empty and loading">
            <div className="grid w-full gap-4 sm:grid-cols-2">
              <EmptyState
                title="No players yet"
                description="Share the room code to get started."
              />
              <div className="rounded-lg border border-border p-4">
                <SkeletonText lines={4} />
              </div>
            </div>
          </Row>
          <Row label="Progress steps">
            <ProgressSteps
              current={2}
              steps={[
                { id: 'lobby', label: 'Lobby' },
                { id: 'q1', label: 'Round 1' },
                { id: 'q2', label: 'Round 2' },
                { id: 'final', label: 'Results' },
              ]}
            />
          </Row>
          <Row label="Modal and toast">
            <Button
              variant="secondary"
              onClick={() => {
                setModalOpen(true);
              }}
            >
              Open modal
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                toast.success('Room locked', 'New players cannot join.');
              }}
            >
              Show toast
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                toast.error('Could not save', 'Check your connection.');
              }}
            >
              Show error toast
            </Button>
          </Row>
          <Modal
            open={modalOpen}
            onOpenChange={setModalOpen}
            title="Kick player?"
            description="They can rejoin unless you ban them."
            footer={
              <>
                <Button variant="ghost" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button variant="danger" onClick={() => setModalOpen(false)}>
                  Kick
                </Button>
              </>
            }
          >
            <p className="text-body text-text-muted">
              Rahul Sharma will be removed from the lobby.
            </p>
          </Modal>
        </Section>

        <Section title={t('styleguide.sections.layout')}>
          <Row label="QR card">
            <QRCard
              roomCode="ABCD"
              joinUrl="https://play.example.com/play?code=ABCD"
              qr={<QRCodeSVG value="https://play.example.com/play?code=ABCD" size={96} />}
            />
          </Row>
          <Row label="Player chips">
            <PlayerChips
              players={[
                { id: '1', name: 'Rahul', isFacilitator: true },
                { id: '2', name: 'Priya' },
                { id: '3', name: 'राहुल' },
                { id: '4', name: 'Aditya', offline: true },
              ]}
            />
          </Row>
          <Row label="Host stage (16:9)">
            <div className="w-full overflow-hidden rounded-lg border border-border">
              <div className="aspect-video">
                <HostStage className="min-h-0 h-full">
                  <div className="text-center">
                    <p className="text-label uppercase text-text-muted">Question 3 of 10</p>
                    <h3 className="text-display font-bold">Which city is this?</h3>
                  </div>
                </HostStage>
              </div>
            </div>
          </Row>
          <Row label="Controller shell (360px)">
            <div className="h-[28rem] w-[22.5rem] overflow-hidden rounded-lg border border-border">
              <ControllerShell
                safeArea={false}
                header={<p className="font-mono text-code text-brand">ABCD</p>}
                actions={
                  <Button fullWidth size="lg">
                    Lock in answer
                  </Button>
                }
              >
                <WaitingScreen title="You are in!" description="Waiting for the host to start…" />
              </ControllerShell>
            </div>
          </Row>
          <Row label="Scoreboard panel">
            <div className="h-64 w-full">
              <ScoreboardPanel>
                <Leaderboard entries={LEADERBOARD} />
              </ScoreboardPanel>
            </div>
          </Row>
        </Section>
      </main>
    </div>
  );
}
