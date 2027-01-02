// Rc2 Kakui
/** A phone IMEI has 15 digits and the last one is a Luhn check digit (BRD). */
export function isValidImei(value: string) {
  if (!/^\d{15}$/.test(value)) return false;
  const sum = [...value].reduce((total, char, i) => {
    const d = Number(char) * (i % 2 ? 2 : 1);
    return total + (d > 9 ? d - 9 : d);
  }, 0);
  return sum % 10 === 0;
}
