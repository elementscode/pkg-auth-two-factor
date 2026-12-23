/** @test tx=false */

import { db, equal, test } from "@elements/app";
import { User, createUser } from "@elements/identity";
import { MAX_FAILED_CODES } from "./models";
import { beginEnrollment, checkCode, confirmEnrollment, isLocked } from "./services";
import { stepAt, totp } from "./totp";

/*
 * These tests commit for real, because wrong codes sent at the same moment
 * are separate requests on separate database connections. Inside a test's
 * own transaction there is one connection and nothing runs in parallel.
 * Each test deletes the user it made, and the user's secret goes with it.
 */

/* A fixed moment for the codes in these tests, and the length of a step. */
const NOW = 1_800_000_000_000;
const LATER = NOW + 30_000;

interface Enrolled {
  user: User;
  secret: string;
}

/* A user with two-factor on, confirmed at NOW. */
function enroll(name: string): Enrolled {
  const user = createUser({ email: `${name}.${crypto.randomUUID().slice(0, 8)}@twofactor.test`, name });
  const secret = beginEnrollment(user.id).secret;

  confirmEnrollment(user.id, totp(secret, stepAt(NOW)), NOW);

  return { user, secret };
}

function removeUser(user: User): void {
  db.query`
    delete from identity.users
    where id = ${user.id}
  `;
}

/* A code that is wrong for the secret at LATER. */
function wrongCode(secret: string): string {
  return totp(secret, stepAt(LATER)) === "000000" ? "111111" : "000000";
}

interface Failures {
  failedCount: number;
  locked: boolean;
}

function failuresOf(user: User): Failures {
  return db.query<Failures>`
    select
      failedCount,
      coalesce(lockedUntil > now(), false) as locked
    from twoFactor.secrets
    where userId = ${user.id}
  `.firstOrThrow();
}

/* Sends this many wrong codes for one user at the same moment. */
async function guessTogether(enrolled: Enrolled, guesses: number): Promise<void> {
  const sent: Promise<boolean>[] = [];

  for (let i = 0; i < guesses; i++) {
    sent.push((async () => checkCode(enrolled.user.id, wrongCode(enrolled.secret), LATER))());
  }

  await Promise.all(sent);
}

test("wrong codes sent at the same moment", () => {
  test("fewer than the limit are each counted once and do not lock the codes", async () => {
    const enrolled = enroll("ada");

    try {
      await guessTogether(enrolled, MAX_FAILED_CODES - 1);

      equal(failuresOf(enrolled.user), { failedCount: MAX_FAILED_CODES - 1, locked: false });
      equal(checkCode(enrolled.user.id, totp(enrolled.secret, stepAt(LATER)), LATER), true);
    } finally {
      removeUser(enrolled.user);
    }
  });

  test("more than twice the limit lock the codes, and the lock holds against the right code", async () => {
    const enrolled = enroll("grace");

    try {
      await guessTogether(enrolled, MAX_FAILED_CODES * 2 + 2);

      // The failure that locks sets the count to zero. No guess after it is counted.
      equal(failuresOf(enrolled.user), { failedCount: 0, locked: true });
      equal(isLocked(enrolled.user.id), true);
      equal(
        checkCode(enrolled.user.id, totp(enrolled.secret, stepAt(LATER)), LATER),
        false,
        "the right code is refused while locked",
      );
      equal(failuresOf(enrolled.user), { failedCount: 0, locked: true });
    } finally {
      removeUser(enrolled.user);
    }
  });
});
