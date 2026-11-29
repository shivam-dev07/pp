import { describe, expect, it } from 'vitest';

import { degradationMessage } from '../src/net/server-status.js';

describe('degradation message', () => {
  it('says nothing when healthy', () => {
    expect(degradationMessage(null)).toBeNull();
  });

  it('explains a Redis outage in terms a host can act on', () => {
    const message = degradationMessage('redis_unavailable');
    expect(message).toContain('memory');
    // The point of the notice is that the host knows the consequence, not the cause.
    expect(message).toMatch(/rejoin|restart/u);
  });

  it('falls back to a generic message for an unknown reason', () => {
    const message = degradationMessage('something_new');
    expect(message).toContain('reduced mode');
  });
});
