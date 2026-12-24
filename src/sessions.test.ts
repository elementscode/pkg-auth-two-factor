import { Request, Response, db, equal, session, test } from "@elements/app";
import { User, createUser, currentUser, signIn } from "@elements/auth";
import { RECOVERY_CODE_COUNT } from "./models";
import loadTwoFactorSetup from "./pages/two-factor-setup";
import { confirmSetup, turnOff } from "./rpc";
import { beginEnrollment, challenge, confirmEnrollment, disable, isEnrolled, verify } from "./services";
import { stepAt, totp } from "./totp";

const STEP = 30_000;

function makeUser(name: string): User {
  return createUser({ email: `${name}.${crypto.randomUUID().slice(0, 8)}@tfsessions.test`, name });
}

function appCode(secret: string, ms: number): string {
  return totp(secret, stepAt(ms));
}

/* The id of each session of a user. A request is signed in only while the row of its session exists. */
function sessionIds(userId: string): (string | null)[] {
  return db.query<{ id: string }>`
    select id
    from elements.sessions
    where userId = ${userId}
  `.all().map((row) => row.id);
}

/* Signs a user in on a device and returns the id of that session. The test's own session becomes it. */
function signInOnDevice(user: User): string | null {
  signIn(user.id);

  return session.id();
}

/* The secret the setup page shows the signed-in user. */
function secretOnPage(): string {
  return loadTwoFactorSetup({} as Request, {} as Response).secret;
}

test("the sessions that end when two-factor is turned on or off", () => {
  test("a user who turns two-factor on keeps this session and loses their other two, and no other user loses one", () => {
    const user = makeUser("on");
    const other = makeUser("bystander");
    const bystander = signInOnDevice(other);

    signInOnDevice(user);
    signInOnDevice(user);

    const here = signInOnDevice(user);
    const secret = secretOnPage();

    equal(sessionIds(user.id).length, 3);
    equal(confirmSetup(appCode(secret, Date.now())).length, RECOVERY_CODE_COUNT);

    equal(sessionIds(user.id), [here]);
    equal(currentUser()?.id, user.id);
    equal(sessionIds(other.id), [bystander]);
  });

  test("a wrong code turns nothing on and ends no session", async () => {
    const user = makeUser("wrong");

    signInOnDevice(user);
    signInOnDevice(user);

    const secret = secretOnPage();
    const now = Date.now();
    const right = [now - STEP, now, now + STEP].map((ms) => appCode(secret, ms));
    const wrong = ["000000", "111111", "222222", "333333"].find((code) => !right.includes(code)) ?? "444444";
    let refused = false;

    try {
      await confirmSetup(wrong);
    } catch (error) {
      refused = true;
    }

    equal(refused, true);
    equal(isEnrolled(user.id), false);
    equal(sessionIds(user.id).length, 2);
  });

  test("two-factor turned on for a user by somebody else ends every session of that user, and none of the one who did it", () => {
    const user = makeUser("member");
    const admin = makeUser("admin");

    signInOnDevice(user);
    signInOnDevice(user);

    const adminSession = signInOnDevice(admin);
    const secret = beginEnrollment(user.id).secret;

    confirmEnrollment(user.id, appCode(secret, Date.now()));

    equal(sessionIds(user.id), []);
    equal(sessionIds(admin.id), [adminSession]);
    equal(currentUser()?.id, admin.id);
  });

  test("a user who turns two-factor off keeps this session and loses their other one", () => {
    const user = makeUser("off");
    const earlier = Date.now() - 2 * STEP;
    const before = Date.now() - STEP;

    // Two-factor is turned on from the first device, two steps ago.
    const first = signInOnDevice(user);
    const secret = secretOnPage();

    confirmEnrollment(user.id, appCode(secret, earlier), earlier);

    // A second device signs in with a code, one step ago. The test's session is now that device.
    verify(appCode(secret, before), challenge(user) ?? "", before);

    const second = session.id();

    equal(sessionIds(user.id).sort(), [first, second].sort());

    turnOff(appCode(secret, Date.now()));

    equal(isEnrolled(user.id), false);
    equal(sessionIds(user.id), [second]);
    equal(currentUser()?.id, user.id);
  });

  test("disable for a user by somebody else ends every session of that user, and disable of a user with no two-factor ends none", () => {
    const user = makeUser("target");
    const plain = makeUser("plain");
    const admin = makeUser("admin2");
    const earlier = Date.now() - 2 * STEP;

    signInOnDevice(plain);
    signInOnDevice(user);

    confirmEnrollment(user.id, appCode(secretOnPage(), earlier), earlier);

    const adminSession = signInOnDevice(admin);

    equal(sessionIds(user.id).length, 1);

    disable(user.id);
    disable(plain.id);

    equal(isEnrolled(user.id), false);
    equal(sessionIds(user.id), []);
    equal(sessionIds(plain.id).length, 1);
    equal(sessionIds(admin.id), [adminSession]);
  });

  test("disable with nobody signed in, as a job or a script calls it, ends every session of the user", () => {
    const user = makeUser("scripted");
    const earlier = Date.now() - 2 * STEP;

    signInOnDevice(user);

    confirmEnrollment(user.id, appCode(secretOnPage(), earlier), earlier);

    // The test signs out of a session of another user, so the user's session stays.
    signInOnDevice(makeUser("passerby"));
    session.logout();

    equal(session.isLoggedIn(), false);
    equal(sessionIds(user.id).length, 1);

    disable(user.id);

    equal(sessionIds(user.id), []);
  });
});
