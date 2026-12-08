// Roberto C Kakui
import { describe, expect, it } from 'vitest';
import { countryCode, isCountryCode } from './country.js';

describe('country of origin codes', () => {
  it('accepts real ISO 3166-1 alpha-2 codes', () => {
    for (const code of ['BR', 'CN', 'US', 'IN', 'DE']) expect(isCountryCode(code)).toBe(true);
  });

  it('rejects unknown, reserved and non-country codes', () => {
    for (const code of ['XX', 'ZZ', 'EU', 'UN', 'QO', 'AA', 'BRA', 'br1', '']) expect(isCountryCode(code)).toBe(false);
  });

  it('normalises lower case input to upper case', () => {
    expect(countryCode.parse(' cn ')).toBe('CN');
  });
});
