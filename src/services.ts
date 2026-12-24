import { AuthError, NotFoundError, ValidationError, db, session } from "@elements/app";
import { User, findUser, guardSignIn, hashToken, newToken, signIn } from "@elements/auth";
import { authTwoFactorOptions } from "./configure";
import { CHALLENGE_MINUTES, Enrollment, LOCK_MINUTES, MAX_FAILED_CODES, RECOVERY_CODE_COUNT } from "./models";
import { matchingStep, newRecoveryCode, newSecret, normalizeRecoveryCode, otpauthUri } from "./totp";

interface SecretRow {
  secret: string;
  confirmedAt: Date | null;
  lastStep: number;
}

const WRONG_CODE = "That code is not right. Check the app and try again.";

const TOO_MANY_CODES = `Too many wrong codes. Try again in ${LOCK_MINUTES} minutes.`;

interface LockedSecretRow extends SecretRow {
  locked: boolean;
}

/*
 * Reads a user's secret and locks its row until the transaction of the
 * caller ends, so two checks of one user's codes run one after the other.
 * `locked` is read after the wait for the row, so it is true when another
 * request locked the codes while this one waited.
 */
function lockSecret(userId: string): LockedSecretRow | undefined {
  return db.query<LockedSecretRow>`
    select
      secret,
      confirmedAt,
      lastStep::float8 as lastStep,
      coalesce(lockedUntil > now(), false) as locked
    from authTwoFactor.secrets
    where userId = ${userId}
    for update
  `.first() ?? undefined;
}

/*
 * The sessions that end when a user's two-factor is turned on or off. A
 * session that began under the other setting is one a person who holds only
 * the password may still have. A user who changes their own two-factor
 * keeps the session that changed it and loses every other one. A change
 * made for a user by anyone else, or by a job or a script, ends every
 * session of that user.
 */
function endOtherSessions(userId: string): void {
  if (session.isLoggedIn() && session.userId() === userId) {
    session.logoutOthers();

    return;
  }

  session.logoutUser(userId);
}

/**
 * True when the user has turned two-factor on and confirmed it with a code.
 *
 * @server
 */
export function isEnrolled(userId: string): boolean {
  return !db.query`
    select 1
    from authTwoFactor.secrets
    where userId = ${userId}
      and confirmedAt is not null
  `.empty();
}

/**
 * Starts turning two-factor on for a user: makes their secret and returns
 * it with the otpauth:// address for the QR code. Nothing is required of
 * the user until confirmEnrollment. Called again before that, it makes a
 * new secret, and the one before stops working, so a secret that was shown
 * on a page someone else saw is of no use once the setup is opened again.
 * The count of wrong codes and a lock are kept. A user who is already
 * enrolled is refused.
 *
 * @server
 */
export function beginEnrollment(userId: string): Enrollment {
  const user = findUser(userId);

  if (!user) {
    throw new NotFoundError("No user has this id.");
  }

  return db.tx(() => {
    const before = lockSecret(userId);

    if (before && before.confirmedAt) {
      throw new ValidationError("Two-factor is already on for this user. Turn it off first.");
    }

    const row = db.query<SecretRow>`
      insert into authTwoFactor.secrets (
        userId,
        secret
      ) values (
        ${userId},
        ${newSecret()}
      )
      on conflict (userId) do update
      set secret = excluded.secret
      where authTwoFactor.secrets.confirmedAt is null
      returning
        secret,
        confirmedAt,
        lastStep::float8 as lastStep
    `.firstOrThrow();

    return {
      secret: row.secret,
      uri: otpauthUri(authTwoFactorOptions().issuer, user.email, row.secret),
    };
  });
}

/**
 * True while a user's codes are locked after too many wrong ones.
 *
 * @server
 */
export function isLocked(userId: string): boolean {
  return !db.query`
    select 1
    from authTwoFactor.secrets
    where userId = ${userId}
      and lockedUntil > now()
  `.empty();
}

/*
 * Counts a wrong code for a user. The rule is auth's Postgres function
 * auth.countFailure, which password calls too: a count older than
 * LOCK_MINUTES starts again at one, the count that reaches MAX_FAILED_CODES
 * locks the user's codes for LOCK_MINUTES and starts again at zero, and a
 * lock that has not ended stays as it is.
 */
function recordFailure(userId: string): void {
  db.query`
    update authTwoFactor.secrets s
    set
      (failedCount, lockedUntil) = (
        select
          f.nextFailedCount,
          f.nextLockedUntil
        from auth.countFailure(
          s.failedCount,
          s.lastFailedAt,
          s.lockedUntil,
          ${MAX_FAILED_CODES}::int,
          ${LOCK_MINUTES}::int
        ) f
      ),
      lastFailedAt = now()
    where s.userId = ${userId}
  `;
}

/*
 * True when the code is the app's code for the current time step, the one
 * before or the one after, and that step is later than the last one
 * accepted. The step is stored in the same statement that checks it, so of
 * two requests with one code only the first is accepted.
 */
function acceptAppCode(userId: string, secret: string, code: string, ms: number): boolean {
  const step = matchingStep(secret, code, ms);

  if (step === undefined) {
    return false;
  }

  return !db.query`
    update authTwoFactor.secrets
    set lastStep = ${step}
    where userId = ${userId}
      and lastStep < ${step}
    returning userId
  `.empty();
}

/* True when the code is an unused recovery code of the user, which is then used up. */
function acceptRecoveryCode(userId: string, code: string): boolean {
  return !db.query`
    update authTwoFactor.recoveryCodes
    set usedAt = now()
    where userId = ${userId}
      and codeHash = ${hashToken(normalizeRecoveryCode(code))}
      and usedAt is null
    returning id
  `.empty();
}

/**
 * Checks a code for an enrolled user: a 6 digit code from their app, or one
 * of their recovery codes. A code from the app is accepted once, and a
 * recovery code is used up. A wrong code is counted: MAX_FAILED_CODES in a
 * row lock the user's codes for LOCK_MINUTES, and while locked every code is
 * false. `ms` is the moment to check at, for tests. It signs nobody in.
 *
 * The lock check, the code check and the count are one transaction that
 * holds a lock on the user's row of authTwoFactor.secrets, so codes sent for
 * one user at the same moment are checked one after the other, and none is
 * checked once the codes are locked. A caller that calls this inside its
 * own `db.tx()` must not throw for a wrong code inside that transaction,
 * because the throw would undo the count.
 *
 * @server
 */
export function checkCode(userId: string, code: string, ms: number = Date.now()): boolean {
  const typed = code.trim();

  return db.tx(() => {
    const row = lockSecret(userId);

    if (!row || !row.confirmedAt || row.locked) {
      return false;
    }

    const accepted = /^\d{6}$/.test(typed)
      ? acceptAppCode(userId, row.secret, typed, ms)
      : acceptRecoveryCode(userId, typed);

    if (!accepted) {
      recordFailure(userId);

      return false;
    }

    db.query`
      update authTwoFactor.secrets
      set
        failedCount = 0,
        lockedUntil = null
      where userId = ${userId}
    `;

    return true;
  });
}

/**
 * Finishes turning two-factor on: checks a code from the user's app against
 * the secret from beginEnrollment, and returns 10 recovery codes. The codes
 * are returned this once. Only their hashes are stored. `ms` is the moment
 * to check at, for tests.
 *
 * A wrong code is counted as verify counts one: MAX_FAILED_CODES in a row
 * lock the user's codes for LOCK_MINUTES, and while locked every code is
 * refused. The check and the count are one transaction that holds a lock
 * on the user's row, so codes sent at the same moment are checked one
 * after the other. A wrong code and a lock leave the transaction with a
 * value and throw after it, so the count is kept.
 *
 * @server
 */
export function confirmEnrollment(userId: string, code: string, ms: number = Date.now()): string[] {
  // The recovery codes, or why the setup was not confirmed.
  const outcome = db.tx((): string[] | "locked" | "wrong" => {
    const row = lockSecret(userId);

    if (!row) {
      throw new ValidationError("Start the setup again.");
    }

    if (row.confirmedAt) {
      throw new ValidationError("Two-factor is already on for this user.");
    }

    if (row.locked) {
      return "locked";
    }

    const step = matchingStep(row.secret, code.trim(), ms);

    if (step === undefined) {
      recordFailure(userId);

      return "wrong";
    }

    db.query`
      update authTwoFactor.secrets
      set
        confirmedAt = now(),
        lastStep = ${step},
        failedCount = 0,
        lockedUntil = null
      where userId = ${userId}
    `;

    db.query`
      delete from authTwoFactor.recoveryCodes
      where userId = ${userId}
    `;

    const codes: string[] = [];

    for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
      const recovery = newRecoveryCode();

      codes.push(recovery);

      db.query`
        insert into authTwoFactor.recoveryCodes (
          userId,
          codeHash
        ) values (
          ${userId},
          ${hashToken(normalizeRecoveryCode(recovery))}
        )
      `;
    }

    endOtherSessions(userId);

    return codes;
  });

  if (outcome === "locked") {
    throw new ValidationError(TOO_MANY_CODES);
  }

  if (outcome === "wrong") {
    throw new ValidationError({ code: [WRONG_CODE] });
  }

  return outcome;
}

/**
 * Turns two-factor off for a user: removes their secret. Their recovery
 * codes and any code page waiting for them reference the secret, and
 * Postgres removes them with it. When two-factor was on, the user's other
 * sessions are ended as confirmEnrollment ends them.
 *
 * @server
 */
export function disable(userId: string): void {
  db.tx(() => {
    const removed = db.query<{ wasOn: boolean }>`
      delete from authTwoFactor.secrets
      where userId = ${userId}
      returning confirmedAt is not null as wasOn
    `.first();

    if (removed && removed.wasOn) {
      endOtherSessions(userId);
    }
  });
}

/**
 * What the app passes to the password package's `afterPassword` hook. For a
 * user who is not enrolled it returns undefined, and the password is
 * enough. For an enrolled user it stores a challenge and returns the
 * challenge's token. The app joins the token to the route of its code
 * page, and the page's `load` reads it from `req.params.challenge`, which
 * holds a `:challenge` part of the route or a `challenge` value of the
 * query. The user is signed in only when verify accepts a code for that
 * token.
 *
 * @server
 */
export function challenge(user: User): string | undefined {
  if (!isEnrolled(user.id)) {
    return undefined;
  }

  const token = newToken();

  db.query`
    insert into authTwoFactor.challenges (
      userId,
      tokenHash,
      expiresAt
    ) values (
      ${user.id},
      ${hashToken(token)},
      now() + ${CHALLENGE_MINUTES}::int * interval '1 minute'
    )
  `;

  return token;
}

/**
 * The id of the user a challenge token is waiting for. Undefined when the
 * token was used, has expired, or was never given.
 *
 * @server
 */
export function pendingUserId(token: string): string | undefined {
  if (token === "") {
    return undefined;
  }

  const row = db.query<{ userId: string }>`
    select userId
    from authTwoFactor.challenges
    where tokenHash = ${hashToken(token)}
      and usedAt is null
      and expiresAt > now()
  `.first();

  return row ? row.userId : undefined;
}

/*
 * The name of the Postgres setting that holds the id of the user whose code
 * verify has just accepted. It is set for the current transaction only, so
 * it is on one connection, for one request, and ends with the transaction.
 */
const VERIFIED_SETTING = "authtwofactor.verified_user";

/* Says, for the rest of the caller's transaction, whose code was accepted. "" says nobody's. */
function markVerified(userId: string): void {
  db.query`select set_config(${VERIFIED_SETTING}, ${userId}, true)`;
}

/*
 * The package's sign-in guard, which auth's signIn asks before it starts a
 * session. A user who has not turned two-factor on is allowed. A user who
 * has is allowed only inside the transaction in which verify accepted
 * their code. So a correct password alone never signs an enrolled user in,
 * whether or not the app passed the `afterPassword` hook, and neither does
 * any other code that calls signIn.
 */
function signInGuard(user: User): boolean {
  if (!isEnrolled(user.id)) {
    return true;
  }

  const row = db.query<{ verified: boolean | null }>`
    select current_setting(${VERIFIED_SETTING}, true) = ${user.id}::text as verified
  `.firstOrThrow();

  return row.verified === true;
}

// Added when the module loads, so the guard holds in every process that
// imports the package, whatever the app's setup passes.
guardSignIn(signInGuard);

/**
 * Checks a code from the app, or a recovery code, for the user a challenge
 * token is waiting for, then signs them in with auth's signIn and
 * returns the user. A token signs in once. A wrong code throws a
 * ValidationError and is counted. `ms` is the moment to check at, for
 * tests.
 *
 * @server
 */
export function verify(code: string, token: string, ms: number = Date.now()): User {
  const userId = pendingUserId(token);

  if (!userId) {
    throw new AuthError("Sign in again to get a new code page.");
  }

  if (isLocked(userId)) {
    throw new ValidationError(TOO_MANY_CODES);
  }

  // One transaction: when the challenge was used by another request, or
  // signIn refuses a disabled user, the code is not used up either. A wrong
  // code returns undefined and does not throw here, so its count is kept.
  const user = db.tx(() => {
    if (!checkCode(userId, code, ms)) {
      return undefined;
    }

    const used = !db.query`
      update authTwoFactor.challenges
      set usedAt = now()
      where tokenHash = ${hashToken(token)}
        and usedAt is null
      returning id
    `.empty();

    if (!used) {
      throw new AuthError("Sign in again to get a new code page.");
    }

    // The sign-in guard allows this user for the rest of this transaction
    // only: the code was correct and the challenge is used.
    markVerified(userId);

    try {
      return signIn(userId);
    } finally {
      markVerified("");
    }
  });

  if (!user) {
    throw new ValidationError({ code: [WRONG_CODE] });
  }

  return user;
}
