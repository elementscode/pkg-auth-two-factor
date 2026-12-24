import { AuthError, Request, Response, ValidationError, db, equal, session, test, throws } from "@elements/app";
import * as auth from "@elements/auth";
import { User, createUser, currentUser, hashToken, signIn } from "@elements/auth";
import { createHash } from "#crypto";
import { configure } from "./configure";
import { submitCode, submitSetup, submitTurnOff } from "./forms";
import { CHALLENGE_MINUTES, LOCK_MINUTES, MAX_FAILED_CODES, RECOVERY_CODE_COUNT } from "./models";
import loadTwoFactor from "./pages/two-factor";
import { TwoFactor } from "./pages/two-factor/template";
import loadTwoFactorSetup from "./pages/two-factor-setup";
import { TwoFactorSetup } from "./pages/two-factor-setup/template";
import { qrPath, qrRows } from "./qr";
import { confirmSetup, turnOff } from "./rpc";
import {
  beginEnrollment,
  challenge,
  checkCode,
  confirmEnrollment,
  disable,
  isEnrolled,
  isLocked,
  pendingUserId,
  verify,
} from "./services";
import { QrCode } from "./templates/qr-code";
import { base32Decode, base32Encode, matchingStep, normalizeRecoveryCode, otpauthUri, stepAt, totp } from "./totp";

/* The secret of the RFC 6238 test values, the ASCII text "12345678901234567890", in base32. */
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

/* A fixed moment for the codes in these tests, and the length of a step. */
const NOW = 1_800_000_000_000;
const STEP = 30_000;

/* An email no other test file uses, so two files never wait on one row. */
function uniqueEmail(name: string): string {
  return `${name}.${crypto.randomUUID().slice(0, 8)}@twofactor.test`;
}

function makeUser(name: string): User {
  return createUser({ email: uniqueEmail(name), name });
}

/* The code an authenticator app shows for a secret at a moment. */
function appCode(secret: string, ms: number): string {
  return totp(secret, stepAt(ms));
}

interface Enrolled {
  user: User;
  secret: string;
  recoveryCodes: string[];
}

/* A user with two-factor on, confirmed at NOW. */
function enroll(name: string): Enrolled {
  const user = makeUser(name);
  const secret = beginEnrollment(user.id).secret;
  const recoveryCodes = confirmEnrollment(user.id, appCode(secret, NOW), NOW);

  return { user, secret, recoveryCodes };
}

/* The token that challenge returns for an enrolled user. */
function tokenOf(token: string | undefined): string {
  return token ?? "";
}

/* Every address a page links to, in the order of the page. */
function hrefs(page: string): string[] {
  return [...page.matchAll(/href='([^']*)'/g)].map((match) => match[1].replace(/&amp;/g, "&"));
}

/* A code that is wrong for the secret at a moment. */
function wrongCode(secret: string, ms: number): string {
  return appCode(secret, ms) === "000000" ? "111111" : "000000";
}

test("two-factor", () => {
  test("totp matches the RFC 6238 test values for SHA-1", () => {
    equal(totp(RFC_SECRET, stepAt(59_000), 8), "94287082");
    equal(totp(RFC_SECRET, stepAt(1111111109_000), 8), "07081804");
    equal(totp(RFC_SECRET, stepAt(1111111111_000), 8), "14050471");
    equal(totp(RFC_SECRET, stepAt(1234567890_000), 8), "89005924");
    equal(totp(RFC_SECRET, stepAt(2000000000_000), 8), "69279037");
    equal(totp(RFC_SECRET, stepAt(20000000000_000), 8), "65353130");
    equal(totp(RFC_SECRET, stepAt(59_000)), "287082");
    equal(totp(RFC_SECRET, stepAt(1111111109_000)), "081804");
  });

  test("base32 matches the RFC 4648 test values and decodes what it encodes", () => {
    const text = (value: string) => Uint8Array.from(Buffer.from(value, "ascii"));

    equal(base32Encode(text("f")), "MY");
    equal(base32Encode(text("fo")), "MZXQ");
    equal(base32Encode(text("foob")), "MZXW6YQ");
    equal(base32Encode(text("foobar")), "MZXW6YTBOI");
    equal(base32Encode(text("12345678901234567890")), RFC_SECRET);
    equal(Buffer.from(base32Decode("mzxw 6ytb oi==")).toString("ascii"), "foobar");
    equal(Buffer.from(base32Decode(RFC_SECRET)).toString("ascii"), "12345678901234567890");
  });

  test("matchingStep accepts the previous, current and next step only", () => {
    const step = stepAt(NOW);

    equal(matchingStep(RFC_SECRET, totp(RFC_SECRET, step - 1), NOW), step - 1);
    equal(matchingStep(RFC_SECRET, totp(RFC_SECRET, step), NOW), step);
    equal(matchingStep(RFC_SECRET, totp(RFC_SECRET, step + 1), NOW), step + 1);
    equal(matchingStep(RFC_SECRET, totp(RFC_SECRET, step - 2), NOW), undefined);
    equal(matchingStep(RFC_SECRET, totp(RFC_SECRET, step + 2), NOW), undefined);
  });

  test("beginEnrollment returns a base32 secret and its otpauth address, a new one on each call until confirmed", () => {
    const user = makeUser("ada");

    configure({ issuer: "Example Co" });

    const first = beginEnrollment(user.id);
    const second = beginEnrollment(user.id);

    configure();

    equal(/^[A-Z2-7]{32}$/.test(second.secret), true);
    equal(second.secret === first.secret, false);

    equal(/^[A-Z2-7]{32}$/.test(first.secret), true);
    equal(first.uri, otpauthUri("Example Co", user.email, first.secret));
    equal(first.uri.startsWith(`otpauth://totp/Example%20Co:${encodeURIComponent(user.email)}?secret=${first.secret}&issuer=Example%20Co`), true);
    equal(isEnrolled(user.id), false);
    throws(() => beginEnrollment("00000000-0000-7000-8000-000000000000"));
  });

  test("confirmEnrollment refuses a wrong code, then returns 10 recovery codes for the right one", () => {
    const user = makeUser("grace");
    const secret = beginEnrollment(user.id).secret;

    equal(throws(() => confirmEnrollment(user.id, wrongCode(secret, NOW), NOW)) instanceof ValidationError, true);
    equal(isEnrolled(user.id), false);

    const codes = confirmEnrollment(user.id, appCode(secret, NOW), NOW);

    equal(codes.length, RECOVERY_CODE_COUNT);
    equal(new Set(codes).size, RECOVERY_CODE_COUNT);
    equal(codes.every((code) => /^[a-z2-7]{5}-[a-z2-7]{5}$/.test(code)), true);
    equal(isEnrolled(user.id), true);
    throws(() => confirmEnrollment(user.id, appCode(secret, NOW + STEP), NOW + STEP));
    throws(() => beginEnrollment(user.id));
  });

  test("the recovery codes are stored as hashes", () => {
    const { user, recoveryCodes } = enroll("linus");

    const hashes = db.query<{ codeHash: string }>`
      select codeHash
      from authTwoFactor.recoveryCodes
      where userId = ${user.id}
    `.all().map((row) => row.codeHash);

    equal(hashes.length, RECOVERY_CODE_COUNT);
    equal(hashes.some((hash) => recoveryCodes.includes(hash)), false);
  });

  test("challenge returns nothing for a user who is not enrolled", () => {
    const user = makeUser("margaret");

    equal(challenge(user), undefined);

    beginEnrollment(user.id);

    equal(challenge(user), undefined, "an unconfirmed secret is not enrolled");
  });

  test("challenge returns a token and no address, and verify signs the user in", () => {
    const { user, secret } = enroll("ken");
    const token = tokenOf(challenge(user));

    equal(/^[A-Za-z0-9_-]{43}$/.test(token), true, "a token of auth's newToken, with no path");
    equal(pendingUserId(token), user.id);
    equal(session.isLoggedIn(), false, "the challenge signs nobody in");
    equal(verify(appCode(secret, NOW + STEP), token, NOW + STEP).id, user.id);
    equal(currentUser()?.id, user.id);
    equal(pendingUserId(token), undefined, "a challenge signs in once");
  });

  test("verify refuses a wrong code and leaves the user signed out", () => {
    const { user, secret } = enroll("dennis");
    const token = tokenOf(challenge(user));

    equal(throws(() => verify(wrongCode(secret, NOW + STEP), token, NOW + STEP)) instanceof ValidationError, true);
    equal(session.isLoggedIn(), false);
    equal(pendingUserId(token), user.id);
  });

  test("verify counts a wrong code, though it throws", () => {
    const { user, secret } = enroll("barbara");
    const token = tokenOf(challenge(user));

    let refused = false;

    try {
      verify(wrongCode(secret, NOW + STEP), token, NOW + STEP);
    } catch (err) {
      refused = err instanceof ValidationError;
    }

    equal(refused, true);

    const row = db.query<{ failedCount: number }>`
      select failedCount
      from authTwoFactor.secrets
      where userId = ${user.id}
    `.firstOrThrow();

    equal(row.failedCount, 1);
  });

  test("verify uses up neither the recovery code nor the challenge when the user cannot sign in", () => {
    const { user, recoveryCodes } = enroll("ken");
    const token = tokenOf(challenge(user));

    db.query`
      update auth.users
      set disabledAt = now()
      where id = ${user.id}
    `;

    equal(throws(() => verify(recoveryCodes[0], token, NOW + STEP)) instanceof AuthError, true);
    equal(session.isLoggedIn(), false);
    equal(pendingUserId(token), user.id, "the challenge is still waiting");

    db.query`
      update auth.users
      set disabledAt = null
      where id = ${user.id}
    `;

    equal(verify(recoveryCodes[0], token, NOW + STEP).id, user.id, "the recovery code was not used up");
  });

  test("verify refuses an unknown, an expired and a used challenge", () => {
    const { user, secret } = enroll("barbara");
    const expired = tokenOf(challenge(user));
    const used = tokenOf(challenge(user));

    db.query`
      update authTwoFactor.challenges
      set
        createdAt = now() - interval '1 hour',
        expiresAt = now() - interval '1 second'
      where tokenHash = ${hashToken(expired)}
    `;

    verify(appCode(secret, NOW + STEP), used, NOW + STEP);
    session.logout();

    equal(throws(() => verify(appCode(secret, NOW + 2 * STEP), expired, NOW + 2 * STEP)) instanceof AuthError, true);
    equal(throws(() => verify(appCode(secret, NOW + 2 * STEP), used, NOW + 2 * STEP)) instanceof AuthError, true);
    equal(throws(() => verify(appCode(secret, NOW + 2 * STEP), "no such token", NOW + 2 * STEP)) instanceof AuthError, true);
    equal(throws(() => verify(appCode(secret, NOW + 2 * STEP), "", NOW + 2 * STEP)) instanceof AuthError, true);
    equal(session.isLoggedIn(), false);
  });

  test("a challenge expires", () => {
    const { user } = enroll("edsger");
    const token = tokenOf(challenge(user));

    db.query`
      update authTwoFactor.challenges
      set
        createdAt = now() - interval '1 hour',
        expiresAt = now() - interval '1 second'
      where userId = ${user.id}
    `;

    equal(CHALLENGE_MINUTES > 0, true);
    equal(pendingUserId(token), undefined);
  });

  test("a code from the app works once", () => {
    const { user, secret } = enroll("tony");
    const code = appCode(secret, NOW + STEP);

    equal(checkCode(user.id, appCode(secret, NOW), NOW), false, "the code that confirmed the setup is used");
    equal(checkCode(user.id, code, NOW + STEP), true);
    equal(checkCode(user.id, code, NOW + STEP), false);
    equal(checkCode(user.id, code, NOW + 2 * STEP), false, "still inside the window, still used");
    equal(checkCode(user.id, appCode(secret, NOW + 2 * STEP), NOW + 2 * STEP), true);
  });

  test("a recovery code works once, with or without its dash, in any letter case", () => {
    const { user, recoveryCodes } = enroll("frances");

    equal(checkCode(user.id, recoveryCodes[0], NOW), true);
    equal(checkCode(user.id, recoveryCodes[0], NOW), false);
    equal(checkCode(user.id, recoveryCodes[1].replace("-", "").toUpperCase(), NOW), true);
    equal(checkCode(user.id, "aaaaa-aaaaa", NOW), false);

    const token = tokenOf(challenge(user));

    equal(verify(recoveryCodes[2], token, NOW).id, user.id);
    equal(currentUser()?.id, user.id);
  });

  test("wrong codes lock the user's codes, and the lock ends", () => {
    const { user, secret, recoveryCodes } = enroll("john");
    const later = NOW + STEP;

    for (let i = 0; i < MAX_FAILED_CODES - 1; i++) {
      equal(checkCode(user.id, wrongCode(secret, later), later), false);
    }

    equal(isLocked(user.id), false);
    equal(checkCode(user.id, wrongCode(secret, later), later), false);
    equal(isLocked(user.id), true);
    equal(checkCode(user.id, appCode(secret, later), later), false, "the right code is refused while locked");
    equal(checkCode(user.id, recoveryCodes[0], later), false, "a recovery code is refused while locked");

    const token = tokenOf(challenge(user));

    equal(throws(() => verify(appCode(secret, later), token, later)).message.includes("Too many wrong codes"), true);

    db.query`
      update authTwoFactor.secrets
      set lockedUntil = now() - interval '1 second'
      where userId = ${user.id}
    `;

    equal(isLocked(user.id), false);
    equal(checkCode(user.id, appCode(secret, later), later), true);
  });

  test("a correct code clears the count of wrong ones", () => {
    const { user, secret } = enroll("radia");

    for (let i = 0; i < MAX_FAILED_CODES - 1; i++) {
      checkCode(user.id, wrongCode(secret, NOW + STEP), NOW + STEP);
    }

    equal(checkCode(user.id, appCode(secret, NOW + STEP), NOW + STEP), true);

    for (let i = 0; i < MAX_FAILED_CODES - 1; i++) {
      checkCode(user.id, wrongCode(secret, NOW + 2 * STEP), NOW + 2 * STEP);
    }

    equal(isLocked(user.id), false);
  });

  test("disable turns two-factor off and removes the codes", () => {
    const { user, secret, recoveryCodes } = enroll("leslie");
    const token = tokenOf(challenge(user));

    disable(user.id);

    equal(isEnrolled(user.id), false);
    equal(challenge(user), undefined);
    equal(pendingUserId(token), undefined);
    equal(checkCode(user.id, appCode(secret, NOW + STEP), NOW + STEP), false);
    equal(checkCode(user.id, recoveryCodes[0], NOW), false);
    equal(beginEnrollment(user.id).secret === secret, false, "a new setup gets a new secret");
  });

  test("disable leaves no recovery code and no challenge of the user in the database", () => {
    const { user } = enroll("emptied");

    challenge(user);
    disable(user.id);

    equal(db.query`select 1 from authTwoFactor.recoveryCodes where userId = ${user.id}`.empty(), true);
    equal(db.query`select 1 from authTwoFactor.challenges where userId = ${user.id}`.empty(), true);
  });

  test("deleting a user removes their secret, recovery codes and challenges", () => {
    const { user } = enroll("removed");

    challenge(user);
    db.query`delete from auth.users where id = ${user.id}`;

    equal(db.query`select 1 from authTwoFactor.secrets where userId = ${user.id}`.empty(), true);
    equal(db.query`select 1 from authTwoFactor.recoveryCodes where userId = ${user.id}`.empty(), true);
    equal(db.query`select 1 from authTwoFactor.challenges where userId = ${user.id}`.empty(), true);
  });

  test("the database refuses a recovery code or a challenge for a user with no secret", () => {
    const user = makeUser("nosecret");

    throws(() => {
      db.query`
        insert into authTwoFactor.recoveryCodes (userId, codeHash)
        values (${user.id}, ${hashToken("code")})
      `;
    });

    throws(() => {
      db.query`
        insert into authTwoFactor.challenges (userId, tokenHash, expiresAt)
        values (${user.id}, ${hashToken(crypto.randomUUID())}, now() + interval '1 minute')
      `;
    });
  });

  test("the database refuses an empty secret, a negative count or step, a repeated recovery code, and a challenge that expires before it was made", () => {
    const { user, recoveryCodes } = enroll("constraints");

    throws(() => {
      db.query`update authTwoFactor.secrets set secret = '' where userId = ${user.id}`;
    });

    throws(() => {
      db.query`update authTwoFactor.secrets set failedCount = -1 where userId = ${user.id}`;
    });

    throws(() => {
      db.query`update authTwoFactor.secrets set lastStep = -1 where userId = ${user.id}`;
    });

    throws(() => {
      db.query`
        insert into authTwoFactor.recoveryCodes (userId, codeHash)
        values (${user.id}, ${hashToken(normalizeRecoveryCode(recoveryCodes[0]))})
      `;
    });

    throws(() => {
      db.query`
        insert into authTwoFactor.recoveryCodes (userId, codeHash)
        values (${user.id}, '')
      `;
    });

    throws(() => {
      db.query`
        insert into authTwoFactor.challenges (userId, tokenHash, expiresAt)
        values (${user.id}, ${hashToken(crypto.randomUUID())}, now() - interval '1 minute')
      `;
    });

    throws(() => {
      db.query`
        insert into authTwoFactor.challenges (userId, tokenHash, expiresAt)
        values (${user.id}, '', now() + interval '1 minute')
      `;
    });
  });

  test("the failure that locks a user's codes sets the count to zero and the lock to LOCK_MINUTES from now", () => {
    const { user, secret } = enroll("counted");
    const later = NOW + STEP;

    for (let i = 0; i < MAX_FAILED_CODES - 1; i++) {
      checkCode(user.id, wrongCode(secret, later), later);
    }

    const before = db.query<{ failedCount: number; locked: boolean }>`
      select
        failedCount,
        lockedUntil is not null as locked
      from authTwoFactor.secrets
      where userId = ${user.id}
    `.firstOrThrow();

    equal(before, { failedCount: MAX_FAILED_CODES - 1, locked: false });

    checkCode(user.id, wrongCode(secret, later), later);

    const after = db.query<{ failedCount: number; minutes: number }>`
      select
        failedCount,
        round(extract(epoch from lockedUntil - now()) / 60)::int as minutes
      from authTwoFactor.secrets
      where userId = ${user.id}
    `.firstOrThrow();

    equal(after, { failedCount: 0, minutes: LOCK_MINUTES });
  });

  test("wrong codes older than the lock time are not counted", () => {
    const { user, secret } = enroll("stale");
    const later = NOW + STEP;

    for (let i = 0; i < MAX_FAILED_CODES - 1; i++) {
      checkCode(user.id, wrongCode(secret, later), later);
    }

    db.query`
      update authTwoFactor.secrets
      set lastFailedAt = now() - interval '1 hour'
      where userId = ${user.id}
    `;

    checkCode(user.id, wrongCode(secret, later), later);

    equal(isLocked(user.id), false);
  });

  test("confirmSetup and turnOff refuse with nobody signed in, and act on the signed-in user", () => {
    const user = makeUser("shafi");

    equal(throws(() => confirmSetup("000000")) instanceof AuthError, true);
    equal(throws(() => turnOff("000000")) instanceof AuthError, true);

    signIn(user.id);

    const data = loadTwoFactorSetup({} as Request, {} as Response);

    equal(data.enrolled, false);
    // The page's data holds the QR code of the address and not the address.
    equal(data.qr.length > 0, true);
    equal(JSON.stringify(data).includes("otpauth://"), false);
    equal(confirmSetup(appCode(data.secret, Date.now())).length, RECOVERY_CODE_COUNT);
    equal(loadTwoFactorSetup({} as Request, {} as Response), { title: "Two-Factor Sign In", enrolled: true, secret: "", qr: [], code: "" });
    equal(throws(() => turnOff("aaaaa-aaaaa")) instanceof ValidationError, true);
    equal(isEnrolled(user.id), true);
  });

  test("submitSetup and submitTurnOff act on the user whose id they are given, with nobody signed in", () => {
    const user = makeUser("lynn");
    const secret = beginEnrollment(user.id).secret;
    const recoveryCodes = submitSetup(user.id, appCode(secret, Date.now()));

    equal(session.isLoggedIn(), false);
    equal(isEnrolled(user.id), true);

    submitTurnOff(user.id, recoveryCodes[0]);

    equal(isEnrolled(user.id), false);
  });

  test("submitCode signs the waiting user in and returns no address", () => {
    // submitCode checks the code at the present moment, so the setup is confirmed a minute before it.
    const user = makeUser("radia");
    const secret = beginEnrollment(user.id).secret;
    const earlier = Date.now() - 2 * STEP;

    confirmEnrollment(user.id, appCode(secret, earlier), earlier);

    const token = tokenOf(challenge(user));

    const answer: unknown = submitCode({ challenge: token, code: appCode(secret, Date.now()) });

    equal(answer, undefined);
    equal(currentUser()?.id, user.id);
  });

  test("the setup page needs a signed-in user, and the code page says whether the challenge is live", () => {
    const { user } = enroll("joan");
    const token = tokenOf(challenge(user));

    equal(throws(() => loadTwoFactorSetup({} as Request, {} as Response)) instanceof AuthError, true);
    equal(loadTwoFactor({ params: { challenge: token } } as unknown as Request, {} as Response), {
      title: "Enter Your Code",
      challenge: token,
      valid: true,
      code: "",
    });
    equal(loadTwoFactor({ params: {} } as unknown as Request, {} as Response).valid, false);
  });

  test("qrRows draws the same modules as a reference encoder", () => {
    // The expected rows and hashes come from a reference QR encoder, byte
    // mode, error correction level M, for the same text.
    const hash = (text: string) => createHash("sha256").update(qrRows(text).join("\n")).digest("hex");

    equal(qrRows("hello world"), [
      "111111100101101111111",
      "100000100010001000001",
      "101110101111001011101",
      "101110101110101011101",
      "101110101010101011101",
      "100000101001001000001",
      "111111101010101111111",
      "000000001010000000000",
      "101111100101001111100",
      "011011010101111111101",
      "101011110110111001110",
      "101001000101110011100",
      "000101111100111000001",
      "000000001010100011001",
      "111111100001001000110",
      "100000101000010101111",
      "101110101001001100001",
      "101110101100111111000",
      "101110101100100100100",
      "100000100110110011100",
      "111111101101101010010",
    ]);

    const uri = otpauthUri("Example Co", "ada@example.test", "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP");

    equal(qrRows(uri).length, 49);
    equal(hash(uri), "c7cced1d41a6d91e4cec667cff0790e153aeb69782ad56870ef8c1c8f29f28ee");
    equal(hash("x".repeat(100)), "898a791db8daf87950e6fd89cebf33096e6b40e0b49b39bdd015fdd3c07d3ec9");
    equal(hash("x".repeat(213)), "f8a692e420006d88c10e55f6fb2f048c68ad07db0d7c3f134adf4ff3fc04aae2");
    throws(() => qrRows("x".repeat(214)));
  });

  test("the QR code is an SVG with one square for each dark module", () => {
    const rows = qrRows("hello world");
    const dark = rows.join("").split("1").length - 1;
    const svg = new QrCode({ rows }).toHtml();

    equal(qrPath(["10", "01"], 0), "M0,0h1v1h-1zM1,1h1v1h-1z");
    equal(qrPath(rows).split("M").length - 1, dark);
    equal(svg.includes("<svg"), true);
    equal(svg.includes("0 0 29 29"), true);
  });

  test("the page templates show the code form, the secret and the QR code", () => {
    const uri = otpauthUri("Example Co", "ada@example.test", RFC_SECRET);
    const codeData = { title: "Enter Your Code", challenge: "t", valid: true, code: "" };
    const codeLinks = { signIn: "/x/enter", afterSignIn: "/x/home" };
    const setupData = { title: "Two-Factor", enrolled: false, secret: RFC_SECRET, qr: qrRows(uri), code: "" };
    const setupLinks = { setup: "/x/second-step" };
    const code = new TwoFactor({ data: codeData, links: codeLinks }).toHtml();
    const expired = new TwoFactor({ data: { ...codeData, challenge: "", valid: false }, links: codeLinks }).toHtml();
    const setup = new TwoFactorSetup({ data: setupData, links: setupLinks }).toHtml();
    const on = new TwoFactorSetup({
      data: { ...setupData, enrolled: true, secret: "", qr: [] },
      links: setupLinks,
    }).toHtml();

    // Every link of the code page is one the app passed in links.
    equal(hrefs(code), ["/x/enter"]);
    equal(hrefs(expired), ["/x/enter"]);

    // With signIn null the code page keeps its form and draws no link.
    const alone = new TwoFactor({ data: codeData, links: { signIn: null, afterSignIn: "/x/home" } }).toHtml();

    equal(hrefs(alone), []);
    equal(alone.includes("Back to sign in"), false);
    equal(alone.includes("<form"), true);

    // The setup page has no link, and never writes the otpauth:// address.
    equal(hrefs(setup), []);
    equal(hrefs(on), []);

    equal(code.includes("<form"), true);
    equal(expired.includes("<form"), false);
    equal(expired.includes("has expired"), true);
    equal(setup.includes("GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ"), true);
    equal(setup.includes("otpauth://"), false);
    equal(setup.includes("<svg"), true);
    equal(on.includes("Turn off two-factor"), true);
    equal(on.includes("<svg"), false);
  });
});
