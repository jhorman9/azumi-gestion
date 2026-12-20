import assert from "node:assert/strict";
import test from "node:test";
import { getSameOriginUrl, hasSameOrigin } from "../src/lib/security/origin.ts";

test("builds redirects from the public origin instead of the internal URL", () => {
  const request = new Request("https://0.0.0.0:3000/api/auth/login", {
    headers: {
      host: "azumi.example.com",
      origin: "https://azumi.example.com",
    },
  });

  assert.equal(hasSameOrigin(request), true);
  assert.equal(
    getSameOriginUrl(request, "/dashboard").href,
    "https://azumi.example.com/dashboard",
  );
});

test("production builds keep both login and logout on the configured deployment", () => {
  const saved = { ...process.env };
  process.env.NODE_ENV = "production";
  const preview = "https://preview.example.com";
  const live = "https://admin.azumipty.com";
  const request = (origin) =>
    new Request("http://127.0.0.1:3000/api/auth/login", {
      headers: { host: new URL(origin).host, origin },
    });
  try {
    delete process.env.APP_ORIGIN;
    assert.equal(
      getSameOriginUrl(request(live), "/dashboard").href,
      live + "/dashboard",
    );
    assert.equal(hasSameOrigin(request(preview)), false);
    process.env.APP_ORIGIN = preview;
    for (const path of ["/dashboard", "/login", "/login?error=invalid"]) {
      assert.equal(
        getSameOriginUrl(request(preview), path).href,
        preview + path,
      );
    }
    assert.throws(() => getSameOriginUrl(request(live), "/dashboard"));
    assert.equal(hasSameOrigin(request("http://preview.example.com")), false);
    process.env.APP_ORIGIN = preview + "/bad";
    assert.throws(() => getSameOriginUrl(request(preview), "/login"));
  } finally {
    for (const key of ["NODE_ENV", "APP_ORIGIN"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test("rejects redirect targets on a different origin", () => {
  const request = new Request("https://azumi.example.com/api/auth/login", {
    headers: {
      host: "azumi.example.com",
      origin: "https://azumi.example.com",
    },
  });

  assert.throws(
    () => getSameOriginUrl(request, "//attacker.example"),
    /must remain on the request origin/,
  );
});
