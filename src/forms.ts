import { ValidationError } from "@elements/app";
import { identityOptions } from "@elements/identity";
import { CodeForm } from "./models";
import { checkCode, confirmEnrollment, disable, verify } from "./services";

/*
 * What the package's forms do. The code page is public: the person on it
 * has given a password and is not signed in yet, and the challenge token in
 * its address says who is waiting. The setup forms act on one user's own
 * two-factor. Their caller passes the id of the signed-in user, so no
 * function here reads the session.
 */

/**
 * What the code form does: verifies the code for the challenge, which signs
 * the user in, and returns the URL the browser goes to next, which is the
 * `afterSignIn` option of identity.
 *
 * @server
 */
export function submitCode(form: CodeForm): string {
  if (form.code.trim() === "") {
    throw new ValidationError({ code: ["Enter the code from your app."] });
  }

  verify(form.code, form.challenge);

  return identityOptions().afterSignIn;
}

/**
 * What the setup form does: confirms a user's enrollment with a code from
 * their app, and returns their recovery codes.
 *
 * @server
 */
export function submitSetup(userId: string, code: string): string[] {
  return confirmEnrollment(userId, code);
}

/**
 * What the turn-off form does: checks a code for a user, then turns their
 * two-factor off.
 *
 * @server
 */
export function submitTurnOff(userId: string, code: string): void {
  if (!checkCode(userId, code)) {
    throw new ValidationError({ code: ["That code is not right. Check the app and try again."] });
  }

  disable(userId);
}
