// Roberto C Kakui
// Express 5 types route params as string | string[]; we always need a single id here.
export function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}
