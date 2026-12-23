import { requireUser } from "@elements/auth";
import { submitCode, submitSetup, submitTurnOff } from "./forms";
import { CodeForm } from "./models";

/**
 * Checks the code from the code page and signs the waiting user in. Public:
 * the challenge token says who is waiting. It sends the browser nowhere:
 * the page that called it opens the link the app's page passed it.
 *
 * @rpc
 */
export function sendCode(form: CodeForm): void {
  submitCode(form);
}

/**
 * Confirms the signed-in user's setup with a code from their app and
 * returns their recovery codes, which are shown once. It acts on the
 * caller's own two-factor, so its check is auth's requireUser and no
 * `authorize` hook.
 *
 * @rpc
 */
export function confirmSetup(code: string): string[] {
  const user = requireUser();

  return submitSetup(user.id, code);
}

/**
 * Turns two-factor off for the signed-in user, after a correct code. It
 * acts on the caller's own two-factor, so its check is auth's
 * requireUser and no `authorize` hook.
 *
 * @rpc
 */
export function turnOff(code: string): void {
  const user = requireUser();

  submitTurnOff(user.id, code);
}
