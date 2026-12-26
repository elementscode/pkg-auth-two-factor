![The two-factor setup page: a QR code to scan with an authenticator app, the key to type into the app by hand, and a field for the six digit code.](.github/auth-two-factor.png)

# @elements/auth-two-factor

Two-factor authentication (2FA), a second step at sign in for the users of
`@elements/auth`: a 6 digit code from an authenticator app, or a recovery
code. The code comes from the authenticator app on the person's phone.

Install [Elements](https://elements.dev), then add this package to your app:

```bash Terminal
elements install @elements/auth-two-factor
```

Or tell your agent to add `@elements/auth-two-factor` to your app.

## Integration

### Install

```bash Terminal
elements install @elements/auth-two-factor
```

The command also installs `@elements/auth`. The package needs a first step
that checks a password: the examples use `@elements/auth-password`.

### Config Keys

No key must be set. The one key, `issuer`, has a default: see Configuration.

### Setup

```ts setup/packages.ts
import * as authTwoFactor from "@elements/auth-two-factor";

authTwoFactor.configure();
```

A sign in asks for a code once the app passes the `afterPassword` hook under
Hooks. Each user turns two-factor on for their own account. When its module
loads, the package adds a guard with `guardSignIn` of `@elements/auth`: for
a user with two-factor on, `auth.signIn` throws `AuthError` unless `verify`
accepted a code in the same transaction, so a password alone signs that
user in on no page, with or without the hook.

### Routes

The code page is public, and a person opens it after a correct password. The
setup page needs a signed-in user and throws `AuthError` (401) without one.

```ts index.ts
import twoFactor from "#app/pages/account/two-factor";
import twoFactorSetup from "#app/pages/account/two-factor-setup";

app.route("/signin/verify", twoFactor);
app.route("/account/twofactor", twoFactorSetup);
```

```ts app/pages/account/two-factor/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/auth-two-factor/pages/two-factor";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: load(req, res) });
}
```

```ehtml app/pages/account/two-factor/template.ehtml
import "./style.css";
import type { TwoFactorData } from "@elements/auth-two-factor/pages/two-factor";
import { TwoFactor } from "@elements/auth-two-factor/pages/two-factor/template";

<html lang="en" (
  data: TwoFactorData,
)>
  <head><title>{data.title}</title></head>
  <body>
    <TwoFactor
      {data}
      links={{
        signIn: "/signin",
        afterSignIn: "/",
      }}
    />
  </body>
</html>
```

```css app/pages/account/two-factor/style.css
@import "#app/shared/styles/page.css";
```

The setup page is written the same way from `pages/two-factor-setup`, with
`TwoFactorSetupData` and this tag:

```ehtml
<TwoFactorSetup {data} links={{ setup: "/account/twofactor" }} />
```

### Menu

| Path | Label | Icon |
|---|---|---|
| `/account/twofactor` | Two-Factor | `shield` |

### Hooks

The app connects the package to `@elements/auth-password` with that
package's `afterPassword` hook. `challenge(user)` returns a challenge token
for a user who has set two-factor up, and nothing for any other user.

```ts setup/packages.ts
authPassword.configure({}, {
  afterPassword: (user) => authTwoFactor.challenge(user),
});
```

The address of the code page replaces `nextStep: null` in the `links` of the
app's sign-in, sign-up and reset pages:

```ehtml app/pages/account/sign-in/template.ehtml
nextStep: (challenge) => `/signin/verify?challenge=${challenge}`,
```

`elements scaffold show services` describes an app with
`@elements/auth-two-factor`.

## Pages

| Links type | Member | Type | Where it leads |
|---|---|---|---|
| `TwoFactorLinks` | `signIn` | `string \| null` | The app's sign-in page. With `null` the page draws no such link. |
| `TwoFactorLinks` | `afterSignIn` | `string` | Where a person goes once the code signed them in. |
| `TwoFactorSetupLinks` | `setup` | `string` | The setup page itself. |

The code page reads the challenge from `req.params.challenge`: the query
`challenge` or a `:challenge` part of the route. The setup page shows the QR
code and the secret, confirms with a code, and shows the recovery codes
once. For an enrolled user it turns two-factor off after a code. A script
fills the field through `$.data.code`.

`QrCode` from `@elements/auth-two-factor/templates/qr-code` draws
`qrRows(text)` as an SVG. Its attributes are `rows` and `label`.

## Configuration

`configure(opts?: AuthTwoFactorOptions, hooks?: AuthTwoFactorHooks): void`.
`AuthTwoFactorHooks` has no members. An app that sets `issuer` in an
`authTwoFactor` section of `config.jsoc` passes `config.authTwoFactor`.

| Option | Type | Default | Meaning |
|---|---|---|---|
| `issuer` | `string` | `"App"` | The app's name, which an authenticator app shows with the code. |

## API

Each function has the `@server` build tag and is imported from
`@elements/auth-two-factor`. A `userId` is a UUID.

| Function | Result |
|---|---|
| `beginEnrollment(userId): { secret: string, uri: string }` | Makes the user's secret, in base32, and returns it with the `otpauth://` address. Each call before the setup is confirmed makes a new secret, and the secret before it stops working. |
| `confirmEnrollment(userId, code): string[]` | Checks a code from the app and returns 10 recovery codes, this once. Counts a wrong code, and refuses every code while the user's codes are locked. Ends the user's other sessions: every session but this one when the signed-in user is that user, and every session otherwise. |
| `isEnrolled(userId): boolean` | True when the user confirmed their setup. |
| `disable(userId): void` | Removes the user's secret, recovery codes and challenges, and ends the user's other sessions as `confirmEnrollment` does. |
| `challenge(user): string \| undefined` | Takes the `User` of `@elements/auth`. Undefined for a user who is not enrolled. For an enrolled user, the token of a new challenge: 32 random bytes that work for 10 minutes and sign in once. Signs nobody in. |
| `verify(code, token): User` | Checks a code or a recovery code for the challenge token, marks the challenge used and calls `auth.signIn`, in one `db.tx()`. Throws `ValidationError` for a wrong code and `AuthError` for a token that is used, expired or unknown. |
| `checkCode(userId, code): boolean` | Checks and uses up a code for an enrolled user, and counts a wrong one. Signs nobody in. Call it outside a `db.tx()` that is rolled back for a wrong code, because the rollback would undo the count. |
| `isLocked(userId): boolean` | True while the user's codes are locked. |
| `pendingUserId(token): string \| undefined` | The user a challenge token is waiting for. |
| `qrRows(text): string[]`, `qrPath(rows, margin?): string` | The QR code of a text of up to 213 bytes, one string for each row with "1" for a dark module, and the SVG path of those rows. |
| `totp(secret, step, digits?): string` | The code for a base32 secret and a time step. |
| `submitCode({ challenge, code }): void` | The code form's function: `verify` for the challenge token. |
| `submitSetup(userId, code): string[]`, `submitTurnOff(userId, code): void` | The two setup forms' functions, for the user whose id is given. Neither reads the session. |

| Rule | Value |
|---|---|
| Codes | RFC 6238: HMAC-SHA1, 6 digits, a 30 second step. A code for the previous, current or next step is accepted, and a code works once. |
| Recovery codes | 10 for each user, each used once. The table keeps their SHA-256. |
| Lock | 5 wrong codes in a row (`MAX_FAILED_CODES`) lock the user's codes for 15 minutes (`LOCK_MINUTES`). |

## Tables

Schema `authTwoFactor`. The package has no enum type and declares no session
field: nobody has a session before a correct code.

| Table | Columns | Keys and references |
|---|---|---|
| `authTwoFactor.secrets` | `userId`, `createdAt`, `updatedAt`, `secret`, `confirmedAt`, `lastStep`, `failedCount`, `lastFailedAt`, `lockedUntil` | Primary key `userId`, which references `auth.users` with `on delete cascade`. `confirmedAt` is null until the user types a first code. |
| `authTwoFactor.recoveryCodes` | `id`, `createdAt`, `updatedAt`, `userId`, `codeHash`, `usedAt` | `userId` references `authTwoFactor.secrets` with `on delete cascade`. `(userId, codeHash)` is unique. |
| `authTwoFactor.challenges` | `id`, `createdAt`, `updatedAt`, `userId`, `tokenHash`, `expiresAt`, `usedAt` | `userId` references `authTwoFactor.secrets` with `on delete cascade`. `tokenHash` is unique. |
