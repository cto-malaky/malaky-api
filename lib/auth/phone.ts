/** Normalize Palestinian mobile numbers for the OTP database and SMS gateway. */
export function normalizePhone(input: unknown): string {
  let value = String(input ?? "").trim().replace(/[^\d+]/g, "");
  if (value.startsWith("00")) value = `+${value.slice(2)}`;
  if (/^(970|972)05\d{8}$/.test(value)) value = `+${value.slice(0, 3)}${value.slice(4)}`;
  if (/^\+(970|972)05\d{8}$/.test(value)) value = `+${value.slice(1, 4)}${value.slice(5)}`;
  if (/^(970|972)5\d{8}$/.test(value)) value = `+${value}`;
  if (/^05\d{8}$/.test(value)) value = `+970${value.slice(1)}`;
  return value;
}

export function isAllowedPalestineMobile(phone: string): boolean {
  return /^\+(970|972)5\d{8}$/.test(phone);
}

/** 970 and 972 can both be used for the same Palestinian mobile number. */
export function mobileIdentity(input: unknown): string | null {
  const normalized = normalizePhone(input);
  return isAllowedPalestineMobile(normalized) ? normalized.slice(-9) : null;
}
