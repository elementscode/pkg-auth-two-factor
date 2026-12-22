import { Router } from "@elements/app";
import twoFactor from "./pages/two-factor";
import twoFactorSetup from "./pages/two-factor-setup";

/**
 * The package's pages. The code page is public and needs a challenge token.
 * The setup page needs a signed-in user. The app mounts the router at the
 * path it passed to configure:
 *
 *   app.route("/account/*", twoFactorRouter);
 *
 * @server
 */
export const router: Router = new Router();

router.route("/two-factor", twoFactor);
router.route("/two-factor/setup", twoFactorSetup);
