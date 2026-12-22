-- create two factor
--
-- Codes from an authenticator app for the users of @elements/identity, in
-- their own schema. twoFactor.secrets holds the secret each user's app makes
-- codes from. twoFactor.recoveryCodes holds the hashes of the codes a user
-- keeps for when the app is lost. twoFactor.challenges holds a user who gave
-- the right password and has not yet given a code.
--
-- Every statement can run twice without error. The tables are in the
-- twoFactor schema, and the only name outside it is identity.users.

create schema if not exists twoFactor;

create or replace function twoFactor.touchUpdatedAt()
returns trigger
language plpgsql
as $$
begin
  new.updatedAt = now();
  return new;
end;
$$;

create table if not exists twoFactor.secrets (
  userId uuid primary key references identity.users (id) on delete cascade,
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- The shared secret, in base32. A code is computed from it, so it is
  -- stored as it is and not as a hash.
  secret text not null,

  -- Null until the user proves their app works by typing a code from it.
  confirmedAt timestamptz,

  -- The 30 second time step of the last code accepted. A code is accepted
  -- only for a later step, so no code works twice.
  lastStep bigint not null default 0,

  -- Wrong codes in a row, and the lock they lead to.
  failedCount integer not null default 0,
  lastFailedAt timestamptz,
  lockedUntil timestamptz
);

create or replace trigger secretsTouchUpdatedAt
  before update on twoFactor.secrets
  for each row execute function twoFactor.touchUpdatedAt();

create table if not exists twoFactor.recoveryCodes (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  userId uuid not null references identity.users (id) on delete cascade,

  -- The SHA-256 of the code. The code is shown once and not stored.
  codeHash text not null,
  usedAt timestamptz,

  constraint recoveryCodesUserCode unique (userId, codeHash)
);

create or replace trigger recoveryCodesTouchUpdatedAt
  before update on twoFactor.recoveryCodes
  for each row execute function twoFactor.touchUpdatedAt();

create table if not exists twoFactor.challenges (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  userId uuid not null references identity.users (id) on delete cascade,

  -- The SHA-256 of the token in the address of the code page.
  tokenHash text not null unique,
  expiresAt timestamptz not null,
  usedAt timestamptz
);

create index if not exists challengesUserId on twoFactor.challenges (userId);

create or replace trigger challengesTouchUpdatedAt
  before update on twoFactor.challenges
  for each row execute function twoFactor.touchUpdatedAt();
