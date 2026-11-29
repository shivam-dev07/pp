import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/**
 * Prometheus metrics registry (Section P10). Kept in one module so every subsystem increments
 * through typed helpers instead of ad-hoc strings.
 */
export function createMetrics(): Metrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: 'node_' });

  const activeRooms = new Gauge({
    name: 'party_rooms_active',
    help: 'Rooms currently held in memory',
    registers: [registry],
  });
  const activeSockets = new Gauge({
    name: 'party_sockets_active',
    help: 'Connected sockets',
    registers: [registry],
  });
  const playersOnline = new Gauge({
    name: 'party_players_connected',
    help: 'Players with a live socket',
    registers: [registry],
  });
  const intents = new Counter({
    name: 'party_intents_total',
    help: 'Client intents received by event type',
    labelNames: ['type'] as const,
    registers: [registry],
  });
  const rejections = new Counter({
    name: 'party_rejections_total',
    help: 'Rejected messages by protocol error code',
    labelNames: ['code'] as const,
    registers: [registry],
  });
  const intentLatency = new Histogram({
    name: 'party_intent_duration_seconds',
    help: 'Intent handling duration',
    labelNames: ['type'] as const,
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
    registers: [registry],
  });
  const rtt = new Histogram({
    name: 'party_rtt_seconds',
    help: 'Client RTT estimated from pings',
    buckets: [0.01, 0.025, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2],
    registers: [registry],
  });
  const snapshotDuration = new Histogram({
    name: 'party_snapshot_duration_seconds',
    help: 'Time to serialize and persist a room snapshot',
    labelNames: ['target'] as const,
    buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5],
    registers: [registry],
  });
  const outboundDropped = new Counter({
    name: 'party_outbound_dropped_total',
    help: 'Deltas dropped because a socket buffer was saturated',
    registers: [registry],
  });
  const outboundCoalesced = new Counter({
    name: 'party_outbound_coalesced_total',
    help: 'Stale room-state frames replaced by a newer one before being written',
    registers: [registry],
  });
  const redisHealthy = new Gauge({
    name: 'party_redis_healthy',
    help: '1 when the Redis snapshot store is reachable',
    registers: [registry],
  });
  const dbHealthy = new Gauge({
    name: 'party_db_healthy',
    help: '1 when Postgres is reachable',
    registers: [registry],
  });

  // Event-loop lag, published from the sampler in `event-loop-lag.ts` each time /metrics is scraped.
  // Percentiles matter more than the mean: a p99 blowing out while p50 is flat is a different incident
  // from a uniform slowdown, and only the former is worth paging someone for.
  const makeLag = (label: string): Gauge =>
    new Gauge({
      name: `party_event_loop_lag_${label}_seconds`,
      help: `Event loop lag ${label} over the rolling sampling window`,
      registers: [registry],
    });
  const lag = {
    mean: makeLag('mean'),
    p50: makeLag('p50'),
    p90: makeLag('p90'),
    p99: makeLag('p99'),
    max: makeLag('max'),
  };

  return {
    registry,
    activeRooms,
    activeSockets,
    playersOnline,
    intents,
    rejections,
    intentLatency,
    rtt,
    snapshotDuration,
    outboundDropped,
    outboundCoalesced,
    redisHealthy,
    dbHealthy,
    lag,
  };
}

export interface Metrics {
  registry: Registry;
  activeRooms: Gauge;
  activeSockets: Gauge;
  playersOnline: Gauge;
  intents: Counter<'type'>;
  rejections: Counter<'code'>;
  intentLatency: Histogram<'type'>;
  rtt: Histogram;
  snapshotDuration: Histogram<'target'>;
  outboundDropped: Counter;
  outboundCoalesced: Counter;
  redisHealthy: Gauge;
  dbHealthy: Gauge;
  /** Event-loop lag gauges, written by `publishLag` on each scrape. */
  lag: LagGauges;
}

export type LagGauges = Record<'mean' | 'p50' | 'p90' | 'p99' | 'max', Gauge>;

/**
 * Copies a lag summary into the gauges. Called from the /metrics handler so the numbers are no staler
 * than the scrape that contains them.
 */
export function publishLag(
  metrics: Metrics,
  summary: { meanMs: number; p50Ms: number; p90Ms: number; p99Ms: number; maxMs: number },
): void {
  metrics.lag.mean.set(summary.meanMs / 1000);
  metrics.lag.p50.set(summary.p50Ms / 1000);
  metrics.lag.p90.set(summary.p90Ms / 1000);
  metrics.lag.p99.set(summary.p99Ms / 1000);
  metrics.lag.max.set(summary.maxMs / 1000);
}
