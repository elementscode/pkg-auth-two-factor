import { equal, test } from "@elements/app";
import { ReadmeTwoFactor, ReadmeTwoFactorSetup } from "./readme-pages";

/*
 * The README's pages are in readme-pages.ehtml, so the build type checks
 * the links they pass. This test renders them.
 */

/* Every address a page links to, in the order of the page. */
function hrefs(page: string): string[] {
  return [...page.matchAll(/href='([^']*)'/g)].map((match) => match[1].replace(/&amp;/g, "&"));
}

test("the readme's pages pass their links", () => {
  const code = new ReadmeTwoFactor({ data: { title: "Enter Your Code", challenge: "t", valid: true, code: "" } }).toHtml();

  const setup = new ReadmeTwoFactorSetup({
    data: { title: "Two-Factor Sign In", enrolled: true, secret: "", qr: [], code: "" },
  }).toHtml();

  equal(hrefs(code), ["/account/sign-in"]);
  equal(hrefs(setup), []);
  equal(setup.includes("Turn off two-factor"), true);
});
