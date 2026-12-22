import { Request } from "@elements/app";
import { requireUser } from "@elements/identity";
import { twoFactorOptions } from "./configure";
import { TwoFactorSetupViewData, TwoFactorViewData } from "./models";
import { qrRows } from "./qr";
import { beginEnrollment, isEnrolled, pendingUserId } from "./services";

/**
 * The data of the code page, the attributes of TwoFactorView. The page is
 * public. The challenge token is the `challenge` value of the query.
 *
 * @server
 */
export function twoFactorPage(req: Request): TwoFactorViewData {
  const token = String(req.params.challenge ?? "");

  return {
    path: twoFactorOptions().path,
    challenge: token,
    valid: pendingUserId(token) !== undefined,
  };
}

/**
 * The data of the setup page, the attributes of TwoFactorSetupView. It
 * needs a signed-in user, and throws identity's AuthError, status 401,
 * without one. For a user who is not enrolled it starts the enrollment and
 * returns the secret, the otpauth:// address and its QR code.
 *
 * @server
 */
export function twoFactorSetupPage(req: Request): TwoFactorSetupViewData {
  const user = requireUser();
  const path = twoFactorOptions().path;

  if (isEnrolled(user.id)) {
    return { path, enrolled: true, secret: "", uri: "", qr: [] };
  }

  const enrollment = beginEnrollment(user.id);

  return {
    path,
    enrolled: false,
    secret: enrollment.secret,
    uri: enrollment.uri,
    qr: qrRows(enrollment.uri),
  };
}
