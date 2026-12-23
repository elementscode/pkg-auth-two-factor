import { Request, Response } from "@elements/app";
import { requireUser } from "@elements/auth";
import { qrRows } from "../../qr";
import { beginEnrollment, isEnrolled } from "../../services";

/**
 * The address the setup page names. The app's page passes it to
 * `<TwoFactorSetup>` as `links`, so the app's route decides it.
 */
export interface TwoFactorSetupLinks {
  /**
   * The setup page itself. After two-factor is turned off the page says to
   * open this address again to turn it on.
   */
  setup: string;
}

/** What the setup page shows. */
export interface TwoFactorSetupData {
  /** The page's title, for the app's <title>. */
  title: string;

  /** True when the signed-in user has two-factor on. */
  enrolled: boolean;

  /** The secret to type into an app by hand. Empty when enrolled. */
  secret: string;

  /** The otpauth:// address. Empty when enrolled. */
  uri: string;

  /** The QR code of `uri`, as rows of "1" and "0". Empty when enrolled. */
  qr: string[];
}

/**
 * Loads the setup page. It needs a signed-in user, and throws auth's
 * AuthError, status 401, without one. For a user who is not enrolled it
 * starts the enrollment and returns the secret, the otpauth:// address and
 * its QR code.
 */
export default function load(req: Request, res: Response): TwoFactorSetupData {
  const user = requireUser();
  const title = "Two-factor sign in";

  if (isEnrolled(user.id)) {
    return { title, enrolled: true, secret: "", uri: "", qr: [] };
  }

  const enrollment = beginEnrollment(user.id);

  return {
    title,
    enrolled: false,
    secret: enrollment.secret,
    uri: enrollment.uri,
    qr: qrRows(enrollment.uri),
  };
}
