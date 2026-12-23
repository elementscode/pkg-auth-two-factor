-- create two factor
--
-- Codes from an authenticator app for the users of @elements/auth, in
-- their own schema. authTwoFactor.secrets holds the secret each user's app
-- makes codes from. authTwoFactor.recoveryCodes holds the hashes of the
-- codes a user keeps for when the app is lost. authTwoFactor.challenges
-- holds a user who gave the right password and has not yet given a code.
--
-- A recovery code and a challenge exist only for a user who has a secret,
-- so both reference authTwoFactor.secrets and go when the secret does. The
-- secret references auth.users and goes when the user does.
--
-- Every statement can run twice without error. The tables are in the
-- authTwoFactor schema. The names outside it are auth.users and
-- auth.countFailure, the one definition of the lock rule, which the
-- package calls when it counts a wrong code.

create schema if not exists authTwoFactor;

create or replace function authTwoFactor.touchUpdatedAt()
returns trigger
language plpgsql
as $$
begin
  new.updatedAt = now();
  return new;
end;
$$;

create table if not exists authTwoFactor.secrets (
  userId uuid primary key references auth.users (id) on delete cascade,
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- The shared secret, in base32. A code is computed from it, so it is
  -- stored as it is and not as a hash.
  secret text not null check (secret <> ''),

  -- Null until the user proves their app works by typing a code from it.
  confirmedAt timestamptz,

  -- The 30 second time step of the last code accepted. A code is accepted
  -- only for a later step, so no code works twice.
  lastStep bigint not null default 0 check (lastStep >= 0),

  -- Wrong codes in a row. The failure that locks the codes sets it to zero.
  failedCount integer not null default 0 check (failedCount >= 0),

  -- Null until the first wrong code.
  lastFailedAt timestamptz,

  -- While this is in the future, every code is refused. Null when the
  -- user's codes are not locked.
  lockedUntil timestamptz
);

create or replace trigger secretsTouchUpdatedAt
  before update on authTwoFactor.secrets
  for each row execute function authTwoFactor.touchUpdatedAt();

create table if not exists authTwoFactor.recoveryCodes (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- The codes are part of the user's secret, and go when it does.
  userId uuid not null references authTwoFactor.secrets (userId) on delete cascade,

  -- The SHA-256 of the code. The code is shown once and not stored.
  codeHash text not null check (codeHash <> ''),

  -- Null until the code is used.
  usedAt timestamptz,

  constraint recoveryCodesUserCode unique (userId, codeHash)
);

create or replace trigger recoveryCodesTouchUpdatedAt
  before update on authTwoFactor.recoveryCodes
  for each row execute function authTwoFactor.touchUpdatedAt();

create table if not exists authTwoFactor.challenges (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- A challenge is made only for a user with a secret, and goes when the
  -- secret does.
  userId uuid not null references authTwoFactor.secrets (userId) on delete cascade,

  -- The SHA-256 of the token in the address of the code page.
  tokenHash text not null unique check (tokenHash <> ''),
  expiresAt timestamptz not null,

  -- Null until a code signs the user in with this token.
  usedAt timestamptz,

  constraint challengesExpiresAfterCreated check (expiresAt > createdAt)
);

create index if not exists challengesUserId on authTwoFactor.challenges (userId);

create or replace trigger challengesTouchUpdatedAt
  before update on authTwoFactor.challenges
  for each row execute function authTwoFactor.touchUpdatedAt();
