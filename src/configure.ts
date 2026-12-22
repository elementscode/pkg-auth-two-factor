/**
 * Plain values from the app's config.jsoc, passed as `config.twoFactor`.
 */
export interface TwoFactorOptions {
  /** The path the app routes the pages under. Links in the pages start with it. */
  path?: string;

  /** The name of the app, shown beside the code in an authenticator app. */
  issuer?: string;

  /** Where a person is sent after a correct code. */
  afterSignIn?: string;
}

/** The package reports no events and asks the app for no functions yet. */
export interface TwoFactorHooks {
}

const DEFAULTS: Required<TwoFactorOptions> = {
  path: "/account",
  issuer: "App",
  afterSignIn: "/",
};

let options: Required<TwoFactorOptions> = DEFAULTS;

/**
 * Sets the package's options. Call it in the app's setup/packages.ts, which the web
 * server, the job worker and tests all run.
 *
 * @server
 */
export function configure(opts?: TwoFactorOptions, fns?: TwoFactorHooks): void {
  options = { ...DEFAULTS, ...opts };
}

/** @server */
export function twoFactorOptions(): Required<TwoFactorOptions> {
  return options;
}
