import { Request, Response, equal, session, test } from "@elements/app";
import { User, createUser, currentUser, signIn } from "@elements/auth";
import { RECOVERY_CODE_COUNT } from "./models";
import loadTwoFactor from "./pages/two-factor";
import { TwoFactor } from "./pages/two-factor/template";
import loadTwoFactorSetup from "./pages/two-factor-setup";
import { TwoFactorSetup } from "./pages/two-factor-setup/template";
import { confirmSetup, sendCode, turnOff } from "./rpc";
import { beginEnrollment, challenge, confirmEnrollment, isEnrolled, verify } from "./services";
import { stepAt, totp } from "./totp";

/*
 * Each code form keeps the value of its field in the page's `data`, so a
 * test or a script fills it the way `elements man browser` says to: it
 * assigns to the page's data, as `$.data.code = "123456"` in a browser, and
 * then submits. Each test here does that to the data `load` returned: it
 * assigns the code, checks that the page draws it in its input, and sends
 * what the form sends, which is `data.code`.
 */

const STEP = 30_000;
const SETUP_LINKS = { setup: "/x/second-step" };

function makeUser(name: string): User {
  return createUser({ email: `${name}.${crypto.randomUUID().slice(0, 8)}@forms.test`, name });
}

/* The code an authenticator app shows for a secret at a moment. */
function appCode(secret: string, ms: number): string {
  return totp(secret, stepAt(ms));
}

/* A user with two-factor on, confirmed a minute ago, and their secret. */
function enroll(name: string): { user: User; secret: string } {
  const user = makeUser(name);
  const secret = beginEnrollment(user.id).secret;
  const earlier = Date.now() - 2 * STEP;

  confirmEnrollment(user.id, appCode(secret, earlier), earlier);

  return { user, secret };
}

/* The value the page drew in its code input, or null when the input has none. */
function codeIn(page: string): string | null {
  const input = page.match(/<input[^>]*name='code'[^>]*>/)?.[0] ?? "";

  return input.match(/value='([^']*)'/)?.[1] ?? null;
}

test("forms", () => {
  test("the form that turns two-factor on: the field is data.code, and the form confirms the setup", () => {
    const user = makeUser("on");

    signIn(user.id);

    const data = loadTwoFactorSetup({} as Request, {} as Response);

    equal(data.code, "");

    data.code = appCode(data.secret, Date.now());

    equal(codeIn(new TwoFactorSetup({ data, links: SETUP_LINKS }).toHtml()), data.code);
    equal(confirmSetup(data.code).length, RECOVERY_CODE_COUNT);
    equal(isEnrolled(user.id), true);

    session.logout();
  });

  test("the form that turns two-factor off: the field is data.code, and the form turns it off", () => {
    const { user, secret } = enroll("off");

    // A user with two-factor on is signed in by a code, here the code of the step before this one.
    const before = Date.now() - STEP;

    verify(appCode(secret, before), challenge(user) ?? "", before);

    const data = loadTwoFactorSetup({} as Request, {} as Response);

    equal([data.enrolled, data.code], [true, ""]);

    data.code = appCode(secret, Date.now());

    equal(codeIn(new TwoFactorSetup({ data, links: SETUP_LINKS }).toHtml()), data.code);

    turnOff(data.code);

    equal(isEnrolled(user.id), false);

    session.logout();
  });

  test("the code page: the field is data.code, and the form signs the waiting user in", () => {
    const { user, secret } = enroll("code");
    const token = challenge(user) ?? "";
    const data = loadTwoFactor({ params: { challenge: token } } as unknown as Request, {} as Response);

    equal([data.valid, data.code], [true, ""]);

    data.code = appCode(secret, Date.now());

    equal(codeIn(new TwoFactor({ data, links: { signIn: "/x/enter", afterSignIn: "/x/home" } }).toHtml()), data.code);

    sendCode({ challenge: data.challenge, code: data.code });

    equal(currentUser()?.id, user.id);

    session.logout();
  });
});
