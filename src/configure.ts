/**
 * Plain values from the app's config.jsoc, passed as `config.authTwoFactor`.
 */
export interface AuthTwoFactorOptions {
  /** The path the app routes the pages under. Links in the pages start with it. */
  path?: string;

  /** The name of the app, shown beside the code in an authenticator app. */
  issuer?: string;
}

/** The package reports no events and asks the app for no functions yet. */
export interface AuthTwoFactorHooks {
}

const DEFAULTS: Required<AuthTwoFactorOptions> = {
  path: "/account",
  issuer: "App",
};

let options: Required<AuthTwoFactorOptions> = DEFAULTS;

/**
 * Sets the package's options. Call it in the app's setup/packages.ts, which the web
 * server, the job worker and tests all run.
 *
 * @server
 */
export function configure(opts?: AuthTwoFactorOptions, fns?: AuthTwoFactorHooks): void {
  options = { ...DEFAULTS, ...opts };
}

/** @server */
export function authTwoFactorOptions(): Required<AuthTwoFactorOptions> {
  return options;
}
