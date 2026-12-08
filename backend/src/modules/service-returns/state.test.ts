// Roberto C Kakui
import { describe, expect, it } from 'vitest';
import { canTransition } from './state.js';

describe('service order state machine', () => {
  it('follows the normal repair path', () => {
    expect(canTransition('SENT', 'AT_SERVICE_CENTRE')).toBe(true);
    expect(canTransition('AT_SERVICE_CENTRE', 'IN_REPAIR')).toBe(true);
    expect(canTransition('IN_REPAIR', 'REPAIRED')).toBe(true);
    expect(canTransition('REPAIRED', 'RETURN_SENT')).toBe(true);
    expect(canTransition('RETURN_SENT', 'CLOSED')).toBe(true);
  });

  it('allows a device to be declared unrepairable and still returned', () => {
    expect(canTransition('AT_SERVICE_CENTRE', 'UNREPAIRABLE')).toBe(true);
    expect(canTransition('IN_REPAIR', 'UNREPAIRABLE')).toBe(true);
    expect(canTransition('UNREPAIRABLE', 'RETURN_SENT')).toBe(true);
  });

  it('refuses skipped or backward steps', () => {
    expect(canTransition('SENT', 'REPAIRED')).toBe(false);
    expect(canTransition('AT_SERVICE_CENTRE', 'REPAIRED')).toBe(false);
    expect(canTransition('IN_REPAIR', 'RETURN_SENT')).toBe(false);
    expect(canTransition('REPAIRED', 'IN_REPAIR')).toBe(false);
  });

  it('a closed order cannot change', () => {
    for (const to of ['SENT', 'IN_REPAIR', 'RETURN_SENT'] as const) {
      expect(canTransition('CLOSED', to)).toBe(false);
    }
  });
});
