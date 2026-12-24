# @elements/auth-two-factor

Two-factor authentication (2FA), a second step at sign in for the users of `@elements/auth`: a 6 digit code
from an authenticator app, or a recovery code.

## Integration

### Install

```bash Terminal
elements install @elements/auth-two-factor
```

The command also installs `@elements/auth`, a peer dependency. The package
needs a first step that checks a password. The examples use
`@elements/auth-password`, set up as its README says.

### Config Keys

No key must be set. The one key has a default, listed under Configuration.

### Setup

```ts setup/packages.ts
import * as authTwoFactor from "@elements/auth-two-factor";

authTwoFactor.configure();
```

The package has no `authorize` hook. The setup page needs a signed-in user
and throws `AuthError` without one.

No sign in asks for a code until the app passes the `afterPassword` hook
under Hooks. Each user turns two-factor on for their own account, and the
package has no option that requires it of every user. It sends no code by
email or text message: a code comes from the person's authenticator app.

### Routes

These two pages work by themselves: the code page, which a person opens
after a correct password, and the setup page, where a signed-in person turns
two-factor on or off.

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
import "#app/shared/styles/page.css";
import type { TwoFactorData } from "@elements/auth-two-factor/pages/two-factor";
import { TwoFactor } from "@elements/auth-two-factor/pages/two-factor/template";

<html lang="en" (
  data: TwoFactorData,
)>
  <head>
    <title>{data.title}</title>
  </head>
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

```ts app/pages/account/two-factor-setup/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/auth-two-factor/pages/two-factor-setup";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: load(req, res) });
}
```

```ehtml app/pages/account/two-factor-setup/template.ehtml
import "#app/shared/styles/page.css";
import type { TwoFactorSetupData } from "@elements/auth-two-factor/pages/two-factor-setup";
import { TwoFactorSetup } from "@elements/auth-two-factor/pages/two-factor-setup/template";

<html lang="en" (
  data: TwoFactorSetupData,
)>
  <head>
    <title>{data.title}</title>
  </head>
  <body>
    <TwoFactorSetup {data} links={{ setup: "/account/twofactor" }} />
  </body>
</html>
```

An app with no sign-in page of its own to name passes `signIn: null`.

### Menu

| Path | Label | Icon |
|---|---|---|
| `/account/twofactor` | Two-Factor | `shield` |

### Hooks

The package has no hooks. The app connects it to `@elements/auth-password`
with the `afterPassword` hook of that package. `challenge(user)` returns a
challenge token for a user who has set two-factor up, and nothing for any
other user, whom the password signs in.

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

`elements scaffold show services` describes the services scaffold, which uses
this package in `setup/packages.ts` and `app/pages/two-factor/template.ehtml`.

## Pages

Each data type has a `title`.

| Page folder | Tag | Data type | Links type | What `load` checks |
|---|---|---|---|---|
| `pages/two-factor` | `<TwoFactor>` | `TwoFactorData` | `TwoFactorLinks` | Whether `req.params.challenge`, the `challenge` value of the query or a `:challenge` part of the route, is a live challenge. The page is public. |
| `pages/two-factor-setup` | `<TwoFactorSetup>` | `TwoFactorSetupData` | `TwoFactorSetupLinks` | `auth.requireUser()`, which throws `AuthError` (401) without a signed-in user. |

| Links type | Member | Type | Where it leads | With `null` |
|---|---|---|---|---|
| `TwoFactorLinks` | `signIn` | `string \| null` | The app's sign-in page. | The page draws no link back to sign in. |
| `TwoFactorLinks` | `afterSignIn` | `string` | Where a person goes once the code signed them in. | |
| `TwoFactorSetupLinks` | `setup` | `string` | The setup page itself, which the page names after two-factor is turned off. | |

The setup page shows the QR code and the secret in groups of four characters
with a button that copies it, confirms with a code, and then shows the
recovery codes once. It never writes the `otpauth://` address. For
an enrolled user it turns two-factor off after a code.

`QrCode` from `@elements/auth-two-factor/templates/qr-code` draws
`qrRows(text)` as an SVG. Its attributes are `rows` and `label`.

## Configuration

`configure(opts?: AuthTwoFactorOptions, hooks?: AuthTwoFactorHooks): void`

| Option | Type | Default | Meaning |
|---|---|---|---|
| `issuer` | `string` | `"App"` | The app's name, which an authenticator app shows with the code. |

`AuthTwoFactorHooks` has no members. An app that sets `issuer` in an
`authTwoFactor` section of `config.jsoc` passes the section with no cast:

```ts setup/packages.ts
import config from "#config";
import * as authTwoFactor from "@elements/auth-two-factor";

authTwoFactor.configure(config.authTwoFactor);
```

## API

Each function has the `@server` build tag and is imported from
`@elements/auth-two-factor`. A `userId` is a UUID.

| Function | Result |
|---|---|
| `beginEnrollment(userId): { secret: string, uri: string }` | Makes the user's secret, in base32, and returns it with the `otpauth://` address. Returns the same secret until it is confirmed. |
| `confirmEnrollment(userId, code): string[]` | Checks a code from the app and returns 10 recovery codes, this once. |
| `isEnrolled(userId): boolean` | True when the user confirmed their setup. |
| `disable(userId): void` | Removes the user's secret, recovery codes and challenges. |
| `challenge(user): string \| undefined` | Takes the `User` of `@elements/auth` and reads its `id`. Undefined for a user who is not enrolled. For an enrolled user, the token of a new challenge. Signs nobody in. |
| `verify(code, token): User` | Checks a code or a recovery code for the challenge token, marks the challenge used and calls `auth.signIn`, in one `db.tx()`. Throws `ValidationError` for a wrong code and `AuthError` for a token that is used, expired or unknown. |
| `checkCode(userId, code): boolean` | Checks and uses up a code for an enrolled user, and counts a wrong one. Signs nobody in. |
| `isLocked(userId): boolean` | True while the user's codes are locked. |
| `pendingUserId(token): string \| undefined` | The user a challenge token is waiting for. |
| `qrRows(text): string[]` | The QR code of a text: byte mode, error correction level M, up to 213 bytes. One string for each row, "1" for a dark module. |
| `qrPath(rows, margin?): string` | The SVG path of those rows. |
| `totp(secret, step, digits?): string` | The code for a base32 secret and a time step. |
| `submitCode({ challenge, code }): void` | What the code form does: checks the code, or a recovery code, for the challenge token and signs the waiting user in. |
| `submitSetup(userId, code): string[]`, `submitTurnOff(userId, code): void` | What the two setup forms do, for the user whose id is given. Neither reads the session. |

## Tables

Schema `authTwoFactor`.

| Table | Columns | Keys and references |
|---|---|---|
| `authTwoFactor.secrets` | `userId`, `createdAt`, `updatedAt`, `secret`, `confirmedAt`, `lastStep`, `failedCount`, `lastFailedAt`, `lockedUntil` | Primary key `userId`, which references `auth.users` with `on delete cascade`. Checks refuse an empty `secret`, a negative `lastStep` and a negative `failedCount`. `confirmedAt` is null until the user types a first code. `lockedUntil` is null when the codes are not locked. |
| `authTwoFactor.recoveryCodes` | `id`, `createdAt`, `updatedAt`, `userId`, `codeHash`, `usedAt` | Primary key `id`. `userId` references `authTwoFactor.secrets` with `on delete cascade`. `(userId, codeHash)` is unique. `usedAt` is null until the code is used. |
| `authTwoFactor.challenges` | `id`, `createdAt`, `updatedAt`, `userId`, `tokenHash`, `expiresAt`, `usedAt` | Primary key `id`. `userId` references `authTwoFactor.secrets` with `on delete cascade` and has an index. `tokenHash` is unique and not empty. A check refuses an `expiresAt` that is not after `createdAt`. `usedAt` is null until a code signs the user in with the token. |

The package has no enum type.

| Rule | Value |
|---|---|
| Codes | RFC 6238: HMAC-SHA1, 6 digits, a 30 second step. A code for the previous, current or next step is accepted, and a code works once. |
| Recovery codes | 10 for each user, each used once. The table keeps their SHA-256. |
| Lock | 5 wrong codes in a row (`MAX_FAILED_CODES`) lock the user's codes for 15 minutes (`LOCK_MINUTES`). The Postgres function `auth.countFailure` counts. |
| Challenge | `challenge(user)` stores a row and returns its token: 32 random bytes that work for 10 minutes and sign in once. The package declares no session field, and nobody has a session before a correct code. |

`checkCode` checks the lock, checks the code and counts a wrong one in one
transaction that holds a lock on the user's row of `authTwoFactor.secrets`.
Call it outside a `db.tx()` that is rolled back for a wrong code, because the
rollback would undo the count.
