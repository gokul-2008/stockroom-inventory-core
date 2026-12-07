// Roberto C Kakui
// ISO 3166-1 alpha-2 country codes, validated with the runtime's region data.
import { z } from 'zod';

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
// User-assigned or non-country codes that Intl still names (e.g. ZZ, EU, UN, QO).
const NOT_A_COUNTRY = /^(AA|Q[M-Z]|X[A-Z]|ZZ|EU|EZ|UN)$/;

export function isCountryCode(code: string): boolean {
  if (!/^[A-Z]{2}$/.test(code) || NOT_A_COUNTRY.test(code)) return false;
  return regions.of(code) !== code;
}

export const countryCode = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine(isCountryCode, { message: 'Use an ISO 3166-1 alpha-2 country code, e.g. CN or BR' });
