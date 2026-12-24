import { Request, Response } from "@elements/app";
import { pendingUserId } from "../../services";

/**
 * The addresses the code page links to. The app's page passes them to
 * `<TwoFactor>` as `links`, so the app's routes decide every one.
 */
export interface TwoFactorLinks {
  /**
   * The app's sign-in page. `null` when the app has no page to name, and
   * the code page then draws no link back to it.
   */
  signIn: string | null;

  /** Where a person goes once the code signed them in. */
  afterSignIn: string;
}

/** What the code page shows. */
export interface TwoFactorData {
  /** The page's title, for the app's <title>. */
  title: string;

  /** The token from the address of the page. */
  challenge: string;

  /** False when the token was used, has expired, or was never given. */
  valid: boolean;

  /**
   * The value of the code field. `load` returns "", the field is bound to
   * it, and the form sends it with the challenge.
   */
  code: string;
}

/**
 * Loads the code page. The page is public, so it calls no `authorize`. The
 * challenge token is `req.params.challenge`: a `:challenge` part of the
 * app's route, or the `challenge` value of the query.
 */
export default function load(req: Request, res: Response): TwoFactorData {
  const token = String(req.params.challenge ?? "");

  return {
    title: "Enter Your Code",
    challenge: token,
    valid: pendingUserId(token) !== undefined,
    code: "",
  };
}
