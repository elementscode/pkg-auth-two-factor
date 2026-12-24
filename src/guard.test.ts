import { AuthError, ValidationError, db, equal, session, test, throws } from "@elements/app";
import { User, createUser, currentUser, signIn } from "@elements/auth";
import { beginEnrollment, challenge, confirmEnrollment, disable, verify } from "./services";
import { stepAt, totp } from "./totp";

/*
 * The package's sign-in guard. No test here calls configure() or passes a
 * hook: the guard is added when the package's module loads, so it holds in
 * an app whose setup never connects the `afterPassword` hook. `signIn` of
 * `@elements/auth` is the call the password step makes after a correct
 * password.
 */

const NOW = 1_800_000_000_000;
const STEP = 30_000;

function makeUser(name: string): User {
  return createUser({ email: `${name}.${crypto.randomUUID().slice(0, 8)}@guard.test`, name });
}

function appCode(secret: string, ms: number): string {
  return totp(secret, stepAt(ms));
}

/* A user with two-factor on, confirmed at NOW, and their secret. */
function enroll(name: string): { user: User; secret: string } {
  const user = makeUser(name);
  const secret = beginEnrollment(user.id).secret;

  confirmEnrollment(user.id, appCode(secret, NOW), NOW);

  return { user, secret };
}

function sessionCount(userId: string): number {
  return db.query<{ n: number }>`
    select count(*)::int as n
    from elements.sessions
    where userId = ${userId}
  `.firstOrThrow().n;
}

test("the sign-in guard", () => {
  test("enrolled, and no code given: the password step's signIn is refused and no session starts", () => {
    const { user } = enroll("password-only");
    const error = throws(() => signIn(user.id));

    equal(error instanceof AuthError, true);
    equal((error as AuthError).statusCode, 401);
    equal(session.isLoggedIn(), false);
    equal(currentUser(), undefined);
    equal(sessionCount(user.id), 0);
  });

  test("enrolled, and a challenge was made but no code given: signIn is still refused", () => {
    const { user } = enroll("challenged");

    challenge(user);

    equal(throws(() => signIn(user.id)) instanceof AuthError, true);
    equal(sessionCount(user.id), 0);
  });

  test("enrolled, and a wrong code given: verify signs nobody in, and signIn is still refused", () => {
    const { user, secret } = enroll("wrong");
    const token = challenge(user) ?? "";
    const wrong = appCode(secret, NOW + STEP) === "000000" ? "111111" : "000000";

    equal(throws(() => verify(wrong, token, NOW + STEP)) instanceof ValidationError, true);
    equal(throws(() => signIn(user.id)) instanceof AuthError, true);
    equal(sessionCount(user.id), 0);
  });

  test("enrolled, and the code verified in the same transaction: signed in", () => {
    const { user, secret } = enroll("verified");
    const token = challenge(user) ?? "";

    equal(verify(appCode(secret, NOW + STEP), token, NOW + STEP).id, user.id);
    equal(currentUser()?.id, user.id);
    equal(sessionCount(user.id), 1);
  });

  test("a verified code allows the one sign in it was given for: the next signIn of that user, and of another enrolled user, is refused", () => {
    const { user, secret } = enroll("once");
    const other = enroll("other").user;

    verify(appCode(secret, NOW + STEP), challenge(user) ?? "", NOW + STEP);
    session.logout();

    equal(throws(() => signIn(user.id)) instanceof AuthError, true);
    equal(throws(() => signIn(other.id)) instanceof AuthError, true);
    equal(session.isLoggedIn(), false);
    equal(sessionCount(other.id), 0);
  });

  test("not enrolled: signed in, also with a setup that was begun and never confirmed", () => {
    const plain = makeUser("plain");
    const pending = makeUser("pending");

    beginEnrollment(pending.id);

    equal(signIn(plain.id).id, plain.id);
    equal(currentUser()?.id, plain.id);
    equal(signIn(pending.id).id, pending.id);
    equal(currentUser()?.id, pending.id);
  });

  test("after two-factor is turned off, the password step signs the user in again", () => {
    const { user } = enroll("off");

    equal(throws(() => signIn(user.id)) instanceof AuthError, true);

    disable(user.id);

    equal(signIn(user.id).id, user.id);
    equal(currentUser()?.id, user.id);
  });
});
