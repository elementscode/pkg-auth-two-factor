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

  /**
   * The QR code of the otpauth:// address, as rows of "1" and "0". Empty
   * when enrolled. The address itself holds the secret and is not page data.
   */
  qr: string[];

  /**
   * The value of the code field of the form the page shows, the one that
   * turns two-factor on or the one that turns it off. `load` returns "",
   * the field is bound to it, and the form sends it.
   */
  code: string;
}

/**
 * Loads the setup page. It needs a signed-in user, and throws auth's
 * AuthError, status 401, without one. For a user who is not enrolled it
 * starts the enrollment and returns the secret and the QR code of its
 * otpauth:// address.
 */
export default function load(req: Request, res: Response): TwoFactorSetupData {
  const user = requireUser();
  const title = "Two-Factor Sign In";

  if (isEnrolled(user.id)) {
    return { title, enrolled: true, secret: "", qr: [], code: "" };
  }

  const enrollment = beginEnrollment(user.id);

  return {
    title,
    enrolled: false,
    secret: enrollment.secret,
    qr: qrRows(enrollment.uri),
    code: "",
  };
}
