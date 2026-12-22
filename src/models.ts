/** This many wrong codes in a row lock a user's codes. */
export const MAX_FAILED_CODES = 5;

/** How long the codes stay locked, and how long a wrong code counts. */
export const LOCK_MINUTES = 15;

/** How long a person has to type a code after their password. */
export const CHALLENGE_MINUTES = 10;

/** How many recovery codes a user gets when they turn two-factor on. */
export const RECOVERY_CODE_COUNT = 10;

/** What beginEnrollment returns. */
export interface Enrollment {
  /** The secret in base32, to type into an authenticator app by hand. */
  secret: string;

  /** The otpauth:// address the QR code holds. */
  uri: string;
}

/** The values of the form on the code page. */
export interface CodeForm {
  /** The token from the address of the page. */
  challenge: string;

  /** A 6 digit code from the app, or a recovery code. */
  code: string;
}
