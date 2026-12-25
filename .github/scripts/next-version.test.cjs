const test = require("node:test");
const assert = require("node:assert/strict");
const { nextVersion } = require("./next-version.cjs");

test("bumps the latest release", () => {
  assert.equal(nextVersion("v2.1.9", "patch"), "2.1.10");
  assert.equal(nextVersion("v2.1.9", "minor"), "2.2.0");
  assert.equal(nextVersion("v2.1.9", "major"), "3.0.0");
});

test("leaves the alpha line above every nightly, so those installs are offered the release", () => {
  // Nightlies were 2.0.1-nightly.*, which sorts above 2.0.0 and below 2.0.1.
  assert.equal(nextVersion("v2.0.0-alpha.13", "patch"), "2.0.1");
  assert.equal(nextVersion("v2.0.0-alpha.13", "minor"), "2.1.0");
});

test("a test build sorts between the latest release and the next one", () => {
  assert.equal(nextVersion("v2.1.0", "test build", "57"), "2.1.1-rc.57");
});

test("refuses a tag or kind it does not know", () => {
  assert.throws(() => nextVersion("", "patch"), /latest release tag/);
  assert.throws(() => nextVersion("v2.1.0", "nightly"), /Unknown release kind/);
});
