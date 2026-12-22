# @elements/two-factor

A second step at sign in for the users of `@elements/identity`: a 6 digit
code from an authenticator app, or a recovery code. Identity is a peer
dependency. The package does not import `@elements/password`. The app
connects the two with password's `afterPassword` hook.

## Tables

Schema `twoFactor`.

- `twoFactor.secrets`: `userId` (references `identity.users`), `secret`,
  `confirmedAt`, `lastStep`, `failedCount`, `lastFailedAt`, `lockedUntil`.
- `twoFactor.recoveryCodes`: `id`, `userId`, `codeHash`, `usedAt`.
- `twoFactor.challenges`: `id`, `userId`, `tokenHash`, `expiresAt`, `usedAt`.

Codes follow RFC 6238: HMAC-SHA1, 6 digits, a 30 second step, written with
Node's `crypto`. A code for the previous, current or next step is accepted.
The last accepted step is stored, so a code works once. 5 wrong codes in a
row lock the user's codes for 15 minutes. A user gets 10 recovery codes,
each used once, and the table keeps their SHA-256.

## The step between password and code

A session exists only after `session.login()`, and a person with a session
is signed in. So the user who gave the right password is not stored in the
session. `challenge(user)` stores a row in `twoFactor.challenges` and returns
`<path>/two-factor?challenge=<token>`. The token is 32 random bytes, works
for 10 minutes and signs in once. `verify(code, token)` checks the code for
the user of that token and then calls `identity.signIn`. The package declares
no session field.

## configure

```ts
configure(opts?: TwoFactorOptions, hooks?: TwoFactorHooks): void
```

| Option | Type | Default | Meaning |
|---|---|---|---|
| `path` | `string` | `"/account"` | The pages are `<path>/two-factor` and `<path>/two-factor/setup`. |
| `issuer` | `string` | `"App"` | The app's name, shown with the code in an authenticator app. |
| `afterSignIn` | `string` | `"/"` | Where the browser goes after a correct code. |

`TwoFactorHooks` has no members.

## Functions

All have the `@server` build tag. Import them from `@elements/two-factor`.

| Function | Result |
|---|---|
| `beginEnrollment(userId): { secret, uri }` | Makes the user's secret and returns it with the `otpauth://` address. Returns the same secret until it is confirmed. |
| `confirmEnrollment(userId, code): string[]` | Checks a code from the app and returns 10 recovery codes, this once. |
| `isEnrolled(userId): boolean` | True when the user confirmed their setup. |
| `disable(userId): void` | Removes the user's secret, recovery codes and challenges. |
| `challenge(user): string \| undefined` | Undefined for a user who is not enrolled. For an enrolled user, the URL of the code page. Pass it to password's `afterPassword`. |
| `verify(code, token): User` | Checks a code or a recovery code for the challenge token, then calls `identity.signIn`. Throws a `ValidationError` for a wrong code and an `AuthError` for a token that is used, expired or unknown. |
| `checkCode(userId, code): boolean` | Checks and uses up a code for an enrolled user, and counts a wrong one. Signs nobody in. |
| `isLocked(userId): boolean` | True while the user's codes are locked. |
| `pendingUserId(token): string \| undefined` | The user a challenge token is waiting for. |
| `qrRows(text): string[]` | The QR code of a text: byte mode, error correction level M, up to 213 bytes. One string for each row, "1" for a dark module. |
| `qrPath(rows, margin?): string` | The SVG path of those rows. |
| `totp(secret, step, digits?): string` | The code for a base32 secret and a time step. |
| `submitCode(form): string`, `submitSetup(code): string[]`, `submitTurnOff(code): void` | What the three forms do. |

## Pages and templates

| Route | View | Page function |
|---|---|---|
| `<path>/two-factor` | `TwoFactorView` from `@elements/two-factor/templates/two-factor-view` | `twoFactorPage(req)` |
| `<path>/two-factor/setup` | `TwoFactorSetupView` from `@elements/two-factor/templates/two-factor-setup-view` | `twoFactorSetupPage(req)` |

The code page is public and needs the `challenge` value in its address. The
setup page calls `identity.requireUser()` and throws `AuthError` (401)
without a signed-in user. It shows the QR code, the secret as text and the
`otpauth://` address, confirms with a code, and then shows the recovery
codes. For an enrolled user it turns two-factor off after a code.

`QrCode` from `@elements/two-factor/templates/qr-code` draws `qrRows(text)`
as an SVG. Its attributes are `rows` and `label`.

## index.ts

The `configure` call goes in the app's `setup/packages.ts`, which every process runs: the web server, the job
worker and tests. The routes go in `index.ts`.

```ts
import * as twoFactor from "@elements/two-factor";
import { router as twoFactorRouter } from "@elements/two-factor/router";

password.configure(config.password, {
  afterPassword: (user) => twoFactor.challenge(user),
});

twoFactor.configure(config.twoFactor, {});

app.route("/account/two-factor/*", twoFactorRouter);
app.route("/account/*", passwordRouter);
```

The mount is `<path>/two-factor/*`. A mounted router answers every address
under its mount, so this line goes before password's `"/account/*"`.

`config.jsoc`:

```jsoc
package: {
  dependencies: {
    "@elements/identity": "^0.1.0",
    "@elements/two-factor": "^0.1.0",
  },
  local: ["@elements/*"],
},

twoFactor: {
  path: "/account",
  issuer: "Books",
  afterSignIn: "/",
},
```
