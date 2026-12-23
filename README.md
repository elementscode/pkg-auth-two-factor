# @elements/auth-two-factor

A second step at sign in for the users of `@elements/auth`: a 6 digit
code from an authenticator app, or a recovery code. Auth is a peer
dependency. The package does not import `@elements/auth-password`. The app
connects the two with the `afterPassword` hook of `@elements/auth-password`.

## Integration

The examples are copied from the scaffold `apps/services`, which signs
people in with `@elements/auth-password`.

### Install

```bash Terminal
elements install @elements/auth-two-factor
```

`elements install` also installs the peer dependency `@elements/auth` when
the app does not have it.

### Config Keys

The package reads one section of the app's `config.jsoc`. Its one key has a
default and works in development and in production as written here. No key
holds a secret, a path or a URL.

```jsoc config.jsoc
authTwoFactor: {
  issuer: "Services",
},
```

`issuer` is the name of the app, which an authenticator app shows with the
code. Where the two pages are, and where a person goes after a correct
code, are routes and links in the app's own code.

### Setup

The call goes in `setup/packages.ts`. The package has no hooks, so the second
argument is empty.

```ts setup/packages.ts
import config from "#config";
import * as authTwoFactor from "@elements/auth-two-factor";

authTwoFactor.configure(config.authTwoFactor, {});
```

### Routes

The package has two pages: the code page, which a person opens after a
correct password, and the setup page, where a signed-in person turns
two-factor on or off. Each is a page of the app, which holds `<html>` and the
app's layout. This is the code page of `apps/services`. `shellFor`, `Shell`,
`AuthLayout` and the favicon are files of that scaffold. The app's template
passes `links`: every address the package's page leads to. `<TwoFactor>`
takes `signIn`, the app's sign-in page, and `afterSignIn`, where a person
goes once the code signed them in. A link left out is a compile error. The
setup page is written the same way with `two-factor-setup`,
`TwoFactorSetup` and `TwoFactorSetupData`, and its `links` is
`{ setup: "/account/two-factor/setup" }`, the address of the page itself.

```ts app/pages/account/two-factor/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/auth-two-factor/pages/two-factor";
import { shellFor } from "#app/shared/shell";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({
    shell: shellFor(req),
    data: load(req, res),
  });
}
```

```ehtml app/pages/account/two-factor/template.ehtml
import "./style.css";
import favicon from "#app/shared/assets/favicons/favicon.svg";
import type { TwoFactorData } from "@elements/auth-two-factor/pages/two-factor";
import { TwoFactor } from "@elements/auth-two-factor/pages/two-factor/template";
import { Shell } from "#app/shared/site";
import { AuthLayout } from "#app/shared/templates/auth-layout";

<html lang="en" class="page-account-two-factor" (
  shell: Shell = { sidebarOpen: true, userName: "" },
  data: TwoFactorData,
)>
  <head>
    <title>{data.title}</title>
    <meta name="description" content="Enter the code from your authenticator app.">
    <link rel="icon" type="image/svg+xml" href={favicon} />
  </head>
  <body>
    <AuthLayout>
      <TwoFactor
        {data}
        links={{
          signIn: "/account/sign-in",
          afterSignIn: "/b",
        }}
      />
    </AuthLayout>
  </body>
</html>
```

The routes go in `index.ts`, at the paths the app chooses. The package does
not know them.

```ts index.ts
import twoFactorCode from "#app/pages/account/two-factor";
import twoFactorSetup from "#app/pages/account/two-factor-setup";

app.route("/account/two-factor", twoFactorCode);
app.route("/account/two-factor/setup", twoFactorSetup);
```

The code page's `load` reads the challenge token from
`req.params.challenge`, which holds the `challenge` value of the query or a
`:challenge` part of the route. With the route above, the address of the
code page for a token is `/account/two-factor?challenge=<token>`. The app
writes that address once, as `nextStep` in the `links` of its sign-in,
sign-up and reset pages (see Hooks).

A person opens the code page before a session exists, so the app's middleware
lets `/account/two-factor` through without a session. The setup page needs a
signed-in user.

### Menu

The menu entry for the setup page, in the form of the menu list in
`app/shared/templates/site-layout/index.ehtml`:

```ts app/shared/templates/site-layout/index.ehtml
{ page: "security", label: "Two-Factor", href: "/account/two-factor/setup", icon: "shield", audience: "staff" },
```

### Hooks

The package has no hooks. The app connects it to
`@elements/auth-password` with the `afterPassword` hook of that package.
After a correct password, `challenge(user)` returns a challenge token for a
user who has set two-factor up, and the person is signed in only after a
correct code. For a user who has not set two-factor up, `challenge` returns
nothing and the password signs the person in.

```ts setup/packages.ts
import * as authPassword from "@elements/auth-password";
import type { AuthPasswordOptions } from "@elements/auth-password";
import * as authTwoFactor from "@elements/auth-two-factor";

authPassword.configure(config.authPassword as AuthPasswordOptions, {
  afterPassword: (user) => authTwoFactor.challenge(user),
});
```

The sign-in form's answer carries the token, and the sign-in page opens the
address its `links.nextStep` makes from it. The app's sign-in template
passes that link, so the path of the code page is written in the app:

```ehtml app/pages/account/sign-in/template.ehtml
<SignIn
  {data}
  links={{
    forgot: "/account/forgot",
    signUp: "/account/sign-up",
    afterSignIn: "/b",
    nextStep: (challenge) => `/account/two-factor?challenge=${challenge}`,
  }}
/>
```

`apps/services` passes `onResetRequested` in the same `configure` call. The
README of `@elements/auth-password` has that hook.

## Tables

Schema `authTwoFactor`.

| Table | Columns | Keys and references |
|---|---|---|
| `authTwoFactor.secrets` | `userId`, `createdAt`, `updatedAt`, `secret`, `confirmedAt`, `lastStep`, `failedCount`, `lastFailedAt`, `lockedUntil` | Primary key `userId`, which references `auth.users` with `on delete cascade`. Checks refuse an empty `secret`, a negative `lastStep` and a negative `failedCount`. `confirmedAt` is null until the user types a first code. `lastFailedAt` is null until the first wrong code. `lockedUntil` is null when the codes are not locked. |
| `authTwoFactor.recoveryCodes` | `id`, `createdAt`, `updatedAt`, `userId`, `codeHash`, `usedAt` | Primary key `id`. `userId` references `authTwoFactor.secrets` with `on delete cascade`. `(userId, codeHash)` is unique. `codeHash` is not empty. `usedAt` is null until the code is used. |
| `authTwoFactor.challenges` | `id`, `createdAt`, `updatedAt`, `userId`, `tokenHash`, `expiresAt`, `usedAt` | Primary key `id`. `userId` references `authTwoFactor.secrets` with `on delete cascade` and has an index. `tokenHash` is unique and not empty. A check refuses an `expiresAt` that is not after `createdAt`. `usedAt` is null until a code signs the user in with the token. |

A recovery code and a challenge reference the user's row of
`authTwoFactor.secrets`, so Postgres refuses either for a user with no secret,
and deleting the secret deletes both. `disable(userId)` deletes the secret.

No column holds a fixed set of values, so the package has no enum type.

Codes follow RFC 6238: HMAC-SHA1, 6 digits, a 30 second step, written with
Node's `crypto`. A code for the previous, current or next step is accepted.
The last accepted step is stored, so a code works once. 5 wrong codes in a
row lock the user's codes for 15 minutes. A user gets 10 recovery codes,
each used once, and the table keeps their SHA-256.

The rule that counts a wrong code and sets the lock is the Postgres function
`auth.countFailure`, which `@elements/auth` creates and
`@elements/auth-password` also calls. `MAX_FAILED_CODES` and `LOCK_MINUTES` are
the two numbers this package passes to it.

`checkCode` checks the lock, checks the code and counts a wrong one in one
transaction that holds a lock on the user's row of `authTwoFactor.secrets`. Codes
sent for one user at the same moment are checked one after the other, the
fifth wrong one locks the codes, and no code after it is checked until the
lock ends. Call `checkCode` outside a `db.tx()` that is rolled back for a
wrong code, because the rollback would undo the count.

`verify` checks the code, marks the challenge used and signs the user in
inside one `db.tx()`. When the challenge was already used, or the user is
disabled, the recovery code is not used up.

## Challenges

A session exists only after `session.login()`, and a person with a session
is signed in. So the user who gave the right password is not stored in the
session. `challenge(user)` stores a row in `authTwoFactor.challenges` and returns
its token, which the app joins to the route of its code page. The token is 32 random bytes, works
for 10 minutes and signs in once. `verify(code, token)` checks the code for
the user of that token and then calls `auth.signIn`. The package declares
no session field.

## Configuration

```ts
configure(opts?: AuthTwoFactorOptions, hooks?: AuthTwoFactorHooks): void
```

| Option | Type | Default | Meaning |
|---|---|---|---|
| `issuer` | `string` | `"App"` | The app's name, shown with the code in an authenticator app. |

`AuthTwoFactorHooks` has no members.

No option holds a path or a URL. After a correct code the code page opens
`links.afterSignIn`, and its link to the sign-in page is `links.signIn`.
The app's page passes both.

## API

All have the `@server` build tag. Import them from `@elements/auth-two-factor`.

| Function | Result |
|---|---|
| `beginEnrollment(userId): { secret, uri }` | Makes the user's secret and returns it with the `otpauth://` address. Returns the same secret until it is confirmed. |
| `confirmEnrollment(userId, code): string[]` | Checks a code from the app and returns 10 recovery codes, this once. |
| `isEnrolled(userId): boolean` | True when the user confirmed their setup. |
| `disable(userId): void` | Removes the user's secret, recovery codes and challenges. |
| `challenge(user): string \| undefined` | Undefined for a user who is not enrolled. For an enrolled user, the token of a new challenge, with no path. Pass it to the `afterPassword` hook of `@elements/auth-password`. |
| `verify(code, token): User` | Checks a code or a recovery code for the challenge token, then calls `auth.signIn`. Throws a `ValidationError` for a wrong code and an `AuthError` for a token that is used, expired or unknown. |
| `checkCode(userId, code): boolean` | Checks and uses up a code for an enrolled user, and counts a wrong one. Signs nobody in. |
| `isLocked(userId): boolean` | True while the user's codes are locked. |
| `pendingUserId(token): string \| undefined` | The user a challenge token is waiting for. |
| `qrRows(text): string[]` | The QR code of a text: byte mode, error correction level M, up to 213 bytes. One string for each row, "1" for a dark module. |
| `qrPath(rows, margin?): string` | The SVG path of those rows. |
| `totp(secret, step, digits?): string` | The code for a base32 secret and a time step. |
| `submitCode(form): void` | What the code form does: checks the code and signs the waiting user in. It returns no address. |
| `submitSetup(userId, code): string[]`, `submitTurnOff(userId, code): void` | What the two setup forms do, for the user whose id is given. Neither reads the session. |

## Pages

Each template draws its heading with `PageHeader` from `@elements/ui`,
from `data.title`, its field in a `FormSection` and its submit button in a
`FormFooter`.

The package has no `<html>` page and no router. Each page is a folder with a
`load` function and a template, and the app routes it from a page of its own.
`load(req, res)` is the default export of `@elements/auth-two-factor/pages/<folder>`, and
the data type is exported from the same file. The tag is exported from
`@elements/auth-two-factor/pages/<folder>/template` and takes two attributes, `data`
and `links`. Each data type has a `title` for the app's `<title>`. The links
type is exported beside the data type. The paths in the table are examples.
The app's routes decide them.

| Page folder | Tag | Data type | Links type | Path an app routes it at | What `load` checks |
|---|---|---|---|---|---|
| `pages/two-factor` | `<TwoFactor>` | `TwoFactorData` | `TwoFactorLinks` | `/account/two-factor` | Whether the `challenge` value in the address is a live challenge. The page is public. |
| `pages/two-factor-setup` | `<TwoFactorSetup>` | `TwoFactorSetupData` | `TwoFactorSetupLinks` | `/account/two-factor/setup` | `auth.requireUser()`, which throws `AuthError` (401) without a signed-in user. |

| Links type | Member | Type | Where it leads |
|---|---|---|---|
| `TwoFactorLinks` | `signIn` | `string` | The app's sign-in page. |
| `TwoFactorLinks` | `afterSignIn` | `string` | Where a person goes once the code signed them in. |
| `TwoFactorSetupLinks` | `setup` | `string` | The setup page itself, which the page names after two-factor is turned off. |

`sendCode(form)`, the `@rpc` function the code form calls, signs the person
in and returns nothing. The page then opens `links.afterSignIn`.

The setup page shows the QR code, the secret as text and the `otpauth://`
address, confirms with a code, and then shows the recovery codes. For an
enrolled user it turns two-factor off after a code.

`QrCode` from `@elements/auth-two-factor/templates/qr-code` draws `qrRows(text)`
as an SVG. Its attributes are `rows` and `label`.
