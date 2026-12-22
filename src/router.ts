import { Router } from "@elements/app";
import twoFactor from "./pages/two-factor";
import twoFactorSetup from "./pages/two-factor-setup";

/**
 * The package's pages. The code page is public and needs a challenge token.
 * The setup page needs a signed-in user. The app mounts the router at
 * `<path>/two-factor/*`, where `path` is the option it passed to configure.
 * A router that is mounted answers every address under its mount, so this
 * mount comes before a wider one such as the password package's:
 *
 *   app.route("/account/two-factor/*", twoFactorRouter);
 *   app.route("/account/*", passwordRouter);
 *
 * @server
 */
export const router: Router = new Router();

router.route("/", twoFactor);
router.route("/setup", twoFactorSetup);
