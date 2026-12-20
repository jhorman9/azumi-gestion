import test from "node:test";
import assert from "node:assert/strict";
import {
  profileSchema,
  passwordChangeSchema,
} from "../src/lib/validation/auth.ts";

test("profile normalizes fields and excludes access flags and credentials", () => {
  const input = {
    name: "  Ana ",
    email: "ANA@example.org ",
    role: "manager",
    password: "ignored",
    is_active: true,
  };
  assert.deepEqual(profileSchema.parse(input), {
    name: "Ana",
    email: "ana@example.org",
    role: "manager",
  });
  for (const change of [
    { role: "menu_editor" },
    { role: "unknown" },
    { name: " " },
    { email: "broken" },
  ]) {
    assert.equal(
      profileSchema.safeParse({ ...input, ...change }).success,
      false,
    );
  }
});

test("changing a password requires exact confirmation and respects bcrypt byte limit", () => {
  const valid = (password, confirmation = password) =>
    passwordChangeSchema.safeParse({ password, confirmation }).success;
  assert.equal(valid("a".repeat(11)), false);
  assert.equal(valid("a".repeat(12)), true);
  assert.equal(valid("ñ".repeat(36)), true);
  assert.equal(valid("ñ".repeat(37)), false);
  assert.equal(valid("a".repeat(12), "a".repeat(12) + " "), false);
});
