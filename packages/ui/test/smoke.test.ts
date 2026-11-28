import { describe, expect, it } from 'vitest';

import { UI_PACKAGE_VERSION, cx } from '../src/index.js';

describe('ui package', () => {
  it('joins class names', () => {
    expect(cx('a', false, 'b', null, undefined, 'c')).toBe('a b c');
  });

  it('exposes a version', () => {
    expect(UI_PACKAGE_VERSION).toBe('0.1.0');
  });
});
