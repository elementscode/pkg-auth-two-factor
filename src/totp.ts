// The "#crypto" import redirect does not resolve on the server yet (see the
// payroll entry in elements/notes/2026-12-22-package-system-issues.md), so
// crypto is imported by its plain name. Every function here that uses it has
// the @server build tag.
import { createHash, createHmac, randomBytes } from "#crypto";

/* Time-based one-time passwords, RFC 6238: HMAC-SHA1 over a 30 second step. */

export const TOTP_DIGITS = 6;
export const TOTP_STEP_SECONDS = 30;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Bytes as base32 text, RFC 4648, without padding. */
export function base32Encode(bytes: Uint8Array): string {
  let text = "";
  let buffer = 0;
  let bits = 0;

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      text += BASE32[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    text += BASE32[(buffer << (5 - bits)) & 31];
  }

  return text;
}

/** The bytes of base32 text. Spaces, padding and letter case are ignored. */
export function base32Decode(text: string): Uint8Array {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;

  for (const char of text.toUpperCase().replace(/[\s=]/g, "")) {
    const value = BASE32.indexOf(char);

    if (value < 0) {
      throw new Error("The text is not base32.");
    }

    buffer = ((buffer << 5) | value) & 0xfff;
    bits += 5;

    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Uint8Array.from(bytes);
}

/** The time step a moment falls in: whole 30 second steps since 1970. */
export function stepAt(ms: number): number {
  return Math.floor(ms / 1000 / TOTP_STEP_SECONDS);
}

/**
 * The code for a secret and a time step, RFC 4226 with the step as the
 * counter. `digits` is 6 for an authenticator app. The RFC's test values
 * have 8.
 *
 * @server
 */
export function totp(secret: string, step: number, digits: number = TOTP_DIGITS): string {
  const counter = Buffer.alloc(8);

  counter.writeBigUInt64BE(BigInt(step));

  const mac = createHmac("sha1", Buffer.from(base32Decode(secret))).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;

  return String(binary % 10 ** digits).padStart(digits, "0");
}

/* Compares two codes without stopping at the first different character. */
function sameCode(a: string, b: string): boolean {
  let diff = a.length ^ b.length;

  for (let i = 0; i < a.length && i < b.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return diff === 0;
}

/**
 * The time step a code is right for, at a moment: the current step, the one
 * before or the one after, to allow for a clock that is a little off.
 * Undefined when the code is right for none of them.
 *
 * @server
 */
export function matchingStep(secret: string, code: string, ms: number): number | undefined {
  const current = stepAt(ms);
  let found: number | undefined = undefined;

  for (const step of [current - 1, current, current + 1]) {
    if (sameCode(totp(secret, step), code)) {
      found = step;
    }
  }

  return found;
}

/**
 * A new random secret: 20 bytes, the size of a SHA-1 key, as base32.
 *
 * @server
 */
export function newSecret(): string {
  return base32Encode(randomBytes(20));
}

/**
 * A new recovery code, such as "k7fq2-m3xzp": 50 random bits.
 *
 * @server
 */
export function newRecoveryCode(): string {
  const text = base32Encode(randomBytes(7)).slice(0, 10).toLowerCase();

  return `${text.slice(0, 5)}-${text.slice(5)}`;
}

/** A recovery code as it is compared: lowercase, without spaces or dashes. */
export function normalizeRecoveryCode(code: string): string {
  return code.toLowerCase().replace(/[\s-]/g, "");
}

/**
 * A new random token for the address of the code page.
 *
 * @server
 */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * The SHA-256 of a token or a recovery code, which is what the database
 * keeps.
 *
 * @server
 */
export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * The otpauth:// address an authenticator app reads from the QR code.
 */
export function otpauthUri(issuer: string, account: string, secret: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const query = `secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;

  return `otpauth://totp/${label}?${query}`;
}
