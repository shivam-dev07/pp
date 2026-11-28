import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/**
 * Prometheus metrics registry (Section P10). Kept in one module so every subsystem increments
 * through typed helpers instead of ad-hoc strings.
 */
export function createMetrics() {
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

  // Event-loop lag sampled on demand by the /metrics route.
  registry.registerMetric(
    new Gauge({
      name: 'party_event_loop_lag_seconds',
      help: 'Event loop lag measured at scrape time',
      collect() {
        const start = process.hrtime.bigint();
        setImmediate(() => {
          const lag = Number(process.hrtime.bigint() - start) / 1e9;
          this.set(lag);
        });
      },
    }),
  );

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
    redisHealthy,
    dbHealthy,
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
  redisHealthy: Gauge;
  dbHealthy: Gauge;
}
