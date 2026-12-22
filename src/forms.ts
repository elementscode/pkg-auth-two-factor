import { ValidationError } from "@elements/app";
import { requireUser } from "@elements/identity";
import { twoFactorOptions } from "./configure";
import { CodeForm } from "./models";
import { checkCode, confirmEnrollment, disable, verify } from "./services";

/*
 * What the package's forms do. The code page is public: the person on it
 * has given a password and is not signed in yet, and the challenge token in
 * its address says who is waiting. The setup page acts on the signed-in
 * user's own two-factor, so it needs identity's requireUser and no
 * `authorize` hook.
 */

/**
 * What the code form does: verifies the code for the challenge, which signs
 * the user in, and returns the URL the browser goes to next.
 *
 * @server
 */
export function submitCode(form: CodeForm): string {
  if (form.code.trim() === "") {
    throw new ValidationError({ code: ["Enter the code from your app."] });
  }

  verify(form.code, form.challenge);

  return twoFactorOptions().afterSignIn;
}

/**
 * What the setup form does: confirms the signed-in user's enrollment with a
 * code from their app, and returns their recovery codes.
 *
 * @server
 */
export function submitSetup(code: string): string[] {
  return confirmEnrollment(requireUser().id, code);
}

/**
 * What the turn-off form does: checks a code for the signed-in user, then
 * turns their two-factor off.
 *
 * @server
 */
export function submitTurnOff(code: string): void {
  const user = requireUser();

  if (!checkCode(user.id, code)) {
    throw new ValidationError({ code: ["That code is not right. Check the app and try again."] });
  }

  disable(user.id);
}
