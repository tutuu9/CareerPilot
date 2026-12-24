/** Checksum used by Polish tax numbers. */
export function isValidNip(value: string): boolean {
  const digits = value.replace(/[\s-]/g, '').replace(/^PL/i, '');
  if (!/^\d{10}$/.test(digits)) return false;
  const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const sum = weights.reduce((total, weight, index) => total + weight * Number(digits[index]), 0);
  return sum % 11 === Number(digits[9]);
}
export const normalizeNip = (value: string): string => value.replace(/[\s-]/g, '').replace(/^PL/i, '');
export const normalizeKrs = (value: string): string | null => {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 1 && digits.length <= 10 ? digits.padStart(10, '0') : null;
};
