export function validPinCredential(value: string): boolean {
  if (/^\p{Decimal_Number}+$/u.test(value)) return /^[0-9]{12}$/.test(value);
  const length = Array.from(value).length;
  return length >= 8 && length <= 128 && !!value.trim() && !/[\p{C}\p{Z}]/u.test(value.replaceAll(' ', ''));
}
