import { AuthError, Request, Response, ValidationError, db, equal, session, test, throws } from "@elements/app";
import { User, createUser, signIn } from "@elements/auth";
import { LOCK_MINUTES, MAX_FAILED_CODES, RECOVERY_CODE_COUNT } from "./models";
import loadTwoFactor from "./pages/two-factor";
import loadTwoFactorSetup from "./pages/two-factor-setup";
import * as rpc from "./rpc";
import { beginEnrollment, challenge, confirmEnrollment, isEnrolled, isLocked } from "./services";
import { stepAt, totp } from "./totp";

/* A fixed moment for the codes in these tests. */
const NOW = 1_800_000_000_000;

function makeUser(name: string): User {
  return createUser({ email: `${name}.${crypto.randomUUID().slice(0, 8)}@enrollment.test`, name });
}

/* The code an authenticator app shows for a secret at a moment. */
function appCode(secret: string, ms: number): string {
  return totp(secret, stepAt(ms));
}

/* A code that is wrong for the secret at NOW and the steps beside it. */
function wrongCode(secret: string): string {
  const right = [NOW - 30_000, NOW, NOW + 30_000].map((ms) => appCode(secret, ms));

  return ["000000", "111111", "222222", "333333"].find((code) => !right.includes(code)) ?? "444444";
}

/* The class of what a call throws, kept without undoing what the call stored. */
async function refusal(call: () => unknown): Promise<string> {
  try {
    await call();
  } catch (error) {
    return error instanceof ValidationError ? `ValidationError ${error.message}` : String(error);
  }

  return "";
}

function failedCount(userId: string): number {
  return db.query<{ failedCount: number }>`
    select failedCount
    from authTwoFactor.secrets
    where userId = ${userId}
  `.firstOrThrow().failedCount;
}

/*
 * Every function of the package a browser can reach. Each `@rpc` function
 * and each page's `load` is public on purpose or reads its user from the
 * session with auth's requireUser. None takes a user id. A new `@rpc`
 * function with no row here fails the first test.
 */
const RPC: Record<string, "public" | "user"> = {
  // The challenge token says who is waiting, and a correct code is what it needs.
  sendCode: "public",
  confirmSetup: "user",
  turnOff: "user",
};

test("two-factor setup and its callers", () => {
  test("the table names every function src/rpc.ts exports", () => {
    equal(Object.keys(RPC).sort(), Object.keys(rpc).sort());
  });

  test("with nobody signed in, the setup page and the two setup functions answer AuthError and store nothing", () => {
    const before = db.query<{ n: number }>`select count(*)::int as n from authTwoFactor.secrets`.firstOrThrow().n;

    const calls: Record<string, () => unknown> = {
      "the setup page": () => loadTwoFactorSetup({} as Request, {} as Response),
      confirmSetup: () => rpc.confirmSetup("000000"),
      turnOff: () => rpc.turnOff("000000"),
    };

    equal(session.isLoggedIn(), false);

    for (const name of Object.keys(calls)) {
      const error = throws(calls[name]);

      equal(error instanceof AuthError, true, name);
      equal((error as AuthError).statusCode, 401, name);
    }

    equal(db.query<{ n: number }>`select count(*)::int as n from authTwoFactor.secrets`.firstOrThrow().n, before);
  });

  test("with nobody signed in, the code page and sendCode give a stranger with no challenge nothing", () => {
    const page = loadTwoFactor({ params: { challenge: "no such token" } } as unknown as Request, {} as Response);

    equal(Object.keys(page).sort(), ["challenge", "code", "title", "valid"]);
    equal(page.valid, false);
    equal(throws(() => rpc.sendCode({ challenge: "no such token", code: "000000" })) instanceof AuthError, true);
    equal(throws(() => rpc.sendCode({ challenge: "", code: "000000" })) instanceof AuthError, true);
    equal(session.isLoggedIn(), false);
  });

  test("the setup functions act on the signed-in user and on no other", async () => {
    const caller = makeUser("caller");
    const other = makeUser("other");
    const otherSecret = beginEnrollment(other.id).secret;

    signIn(caller.id);

    // A code that is right for another user's secret confirms nothing for the caller or for them.
    const data = loadTwoFactorSetup({} as Request, {} as Response);

    equal(data.secret === otherSecret, false);
    equal((await refusal(() => rpc.confirmSetup(appCode(otherSecret, Date.now())))).startsWith("ValidationError"), true);
    equal([isEnrolled(caller.id), isEnrolled(other.id)], [false, false]);

    equal(rpc.confirmSetup(appCode(data.secret, Date.now())).length, RECOVERY_CODE_COUNT);
    equal([isEnrolled(caller.id), isEnrolled(other.id)], [true, false]);
  });

  test("each time the setup is opened before it is confirmed the secret is new, and a code of the one before confirms nothing", async () => {
    const user = makeUser("reopen");
    const first = beginEnrollment(user.id).secret;
    const second = beginEnrollment(user.id).secret;

    signIn(user.id);

    const third = loadTwoFactorSetup({} as Request, {} as Response).secret;

    equal(new Set([first, second, third]).size, 3);
    equal((await refusal(() => confirmEnrollment(user.id, appCode(first, NOW), NOW))).startsWith("ValidationError"), true);
    equal((await refusal(() => confirmEnrollment(user.id, appCode(second, NOW), NOW))).startsWith("ValidationError"), true);
    equal(isEnrolled(user.id), false);
    equal(confirmEnrollment(user.id, appCode(third, NOW), NOW).length, RECOVERY_CODE_COUNT);
  });

  test("confirmEnrollment counts each wrong code, locks at the limit, and refuses the right code while locked", async () => {
    const user = makeUser("guess");
    const secret = beginEnrollment(user.id).secret;
    const wrong = wrongCode(secret);

    for (let i = 1; i < MAX_FAILED_CODES; i++) {
      equal((await refusal(() => confirmEnrollment(user.id, wrong, NOW))).startsWith("ValidationError"), true);
      equal(failedCount(user.id), i, `wrong code ${i} is counted`);
    }

    equal(isLocked(user.id), false);

    await refusal(() => confirmEnrollment(user.id, wrong, NOW));

    equal(isLocked(user.id), true, `wrong code ${MAX_FAILED_CODES} locks the codes`);

    const locked = await refusal(() => confirmEnrollment(user.id, appCode(secret, NOW), NOW));

    equal(locked, `ValidationError Too many wrong codes. Try again in ${LOCK_MINUTES} minutes.`);
    equal(isEnrolled(user.id), false);

    // Opening the setup again gives a new secret and keeps the lock.
    const next = beginEnrollment(user.id).secret;

    equal(isLocked(user.id), true);
    equal(await refusal(() => confirmEnrollment(user.id, appCode(next, NOW), NOW)), locked);

    // The lock ends after LOCK_MINUTES.
    db.query`
      update authTwoFactor.secrets
      set lockedUntil = now() - interval '1 second'
      where userId = ${user.id}
    `;

    equal(confirmEnrollment(user.id, appCode(next, NOW), NOW).length, RECOVERY_CODE_COUNT);
    equal(failedCount(user.id), 0);
  });

  test("a user who is not enrolled gets no challenge, whatever was typed into their setup", () => {
    const user = makeUser("pending");

    beginEnrollment(user.id);

    equal(challenge(user), undefined);
  });
});
