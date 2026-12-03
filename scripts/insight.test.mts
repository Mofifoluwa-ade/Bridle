import assert from "node:assert/strict";
import { cleanAttribution, cleanLabel, parseAttribution, parseInsightBody, validAccount, validVid } from "../lib/insight/shared.ts";

const VID = "0123456789abcdef0123456789abcdef";

// labels
assert.equal(cleanLabel("  RH Flyer!! "), "rh-flyer");
assert.equal(cleanLabel(""), null);
assert.equal(cleanLabel(42), null);
assert.equal(cleanLabel("a".repeat(100))?.length, 40);

// attribution: tags, referrer host, landing path; never the query string or full referrer URL
const a = parseAttribution("?ref=rh-flyer&utm_medium=Social&utm_campaign=Dec", "https://www.x.com/some/path?q=1", "bridle-agent.vercel.app", "/how-it-works");
assert.deepEqual(a, { source: "rh-flyer", medium: "social", campaign: "dec", referrerHost: "x.com", landing: "/how-it-works" });
assert.equal(parseAttribution("?utm_source=tw", "", "b.app", "/").source, "tw");
assert.equal(parseAttribution("", "https://bridle-agent.vercel.app/x", "bridle-agent.vercel.app", "/").referrerHost, null, "own site is not a referrer");
assert.equal(parseAttribution("", "not a url", "b.app", "/").referrerHost, null);
assert.equal(parseAttribution("?ref=x", "", "b.app", "/a?token=secret").landing, null, "a path with a query is dropped");

// the server re-cleans whatever a browser sends
const dirty = cleanAttribution({ source: "<script>", medium: 5, campaign: "OK_1", referrerHost: "evil host", landing: "/ok/path" });
assert.deepEqual(dirty, { source: "script", medium: null, campaign: "ok_1", referrerHost: null, landing: "/ok/path" });
assert.deepEqual(cleanAttribution(null), { source: null, medium: null, campaign: null, referrerHost: null, landing: null });

// ids
assert.ok(validVid(VID));
assert.ok(!validVid("XYZ"));
assert.ok(!validVid(VID.toUpperCase()));
assert.ok(validAccount("sage.testnet"));
assert.ok(validAccount("a1"));
assert.ok(validAccount("a".repeat(64)));
assert.ok(!validAccount("a"));
assert.ok(!validAccount("Sage.testnet"));
assert.ok(!validAccount("bad..name"));
assert.ok(!validAccount("a".repeat(65)));
assert.ok(!validAccount("x; drop table"));

// request bodies
assert.deepEqual(parseInsightBody({ kind: "visit", vid: VID, attr: { source: "tw" } }), {
  kind: "visit",
  vid: VID,
  attr: { source: "tw", medium: null, campaign: null, referrerHost: null, landing: null },
});
assert.equal(parseInsightBody({ kind: "visit", vid: "nope" }), null);
assert.deepEqual(parseInsightBody({ kind: "connect", account: "sage.testnet", vid: VID }), { kind: "connect", account: "sage.testnet", vid: VID });
assert.deepEqual(parseInsightBody({ kind: "seen", account: "sage.testnet", vid: "bad" }), { kind: "seen", account: "sage.testnet", vid: null });
assert.equal(parseInsightBody({ kind: "connect", account: "NOT VALID" }), null);
assert.equal(parseInsightBody({ kind: "other" }), null);
assert.equal(parseInsightBody(null), null);
assert.equal(parseInsightBody("x"), null);

console.log("insight tests passed");
