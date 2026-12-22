import { redirect } from "@elements/app";
import { submitCode, submitSetup, submitTurnOff } from "./forms";
import { CodeForm } from "./models";

/**
 * Checks the code from the code page and signs the waiting user in. Public:
 * the challenge token says who is waiting.
 *
 * @rpc
 */
export function sendCode(form: CodeForm): void {
  redirect(submitCode(form));
}

/**
 * Confirms the signed-in user's setup with a code from their app and
 * returns their recovery codes, which are shown once.
 *
 * @rpc
 */
export function confirmSetup(code: string): string[] {
  return submitSetup(code);
}

/**
 * Turns two-factor off for the signed-in user, after a correct code.
 *
 * @rpc
 */
export function turnOff(code: string): void {
  submitTurnOff(code);
}
