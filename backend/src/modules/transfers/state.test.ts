// Roberto C Kakui
import { describe, expect, it } from 'vitest';
import { assertTransition, canTransition } from './state.js';
import { computeVariance, initialVarianceStatus } from '../counts/variance.js';

describe('transfer state machine', () => {
  it('allows DISPATCHED -> RECEIVED', () => {
    expect(canTransition('DISPATCHED', 'RECEIVED')).toBe(true);
  });

  it('rejects receiving twice', () => {
    expect(canTransition('RECEIVED', 'RECEIVED')).toBe(false);
    expect(() => assertTransition('RECEIVED', 'RECEIVED')).toThrow();
  });

  it('rejects going back to DISPATCHED', () => {
    expect(canTransition('RECEIVED', 'DISPATCHED')).toBe(false);
    expect(canTransition('DISPATCHED', 'DISPATCHED')).toBe(false);
  });
});

describe('count variance', () => {
  it('computes counted minus expected', () => {
    expect(computeVariance(10, 8)).toBe(-2);
    expect(computeVariance(10, 12)).toBe(2);
    expect(computeVariance(5, 5)).toBe(0);
  });

  it('zero variance is approved automatically; any other value stays pending', () => {
    expect(initialVarianceStatus(0)).toBe('APPROVED');
    expect(initialVarianceStatus(-1)).toBe('PENDING');
    expect(initialVarianceStatus(3)).toBe('PENDING');
  });
});
