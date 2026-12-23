import { Request, Response } from "@elements/app";
import { identityOptions } from "@elements/identity";
import { twoFactorOptions } from "../../configure";
import { pendingUserId } from "../../services";

/** What the code page shows. */
export interface TwoFactorData {
  /** The page's title, for the app's <title>. */
  title: string;

  /** The path the app routes the package's pages under. Links start with it. */
  path: string;

  /** The path of the app's sign-in page, from identity's `signInPath` option. */
  signInPath: string;

  /** The token from the address of the page. */
  challenge: string;

  /** False when the token was used, has expired, or was never given. */
  valid: boolean;
}

/**
 * Loads the code page. The page is public, so it calls no `authorize`. The
 * challenge token is the `challenge` value of the query. It has a route's
 * signature, so it can call redirect(), throw a not-found error, or set a
 * status, cookie or header.
 */
export default function load(req: Request, res: Response): TwoFactorData {
  const token = String(req.params.challenge ?? "");

  return {
    title: "Enter Your Code",
    path: twoFactorOptions().path,
    signInPath: identityOptions().signInPath,
    challenge: token,
    valid: pendingUserId(token) !== undefined,
  };
}
