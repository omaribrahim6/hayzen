// Picks the version a release run ships, from the newest published release.
// A prerelease suffix on that release is dropped before bumping: 2.0.0-alpha.13 + patch = 2.0.1.

function nextVersion(latestTag, kind, runNumber) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(latestTag);
  if (!match) throw new Error(`Can't read a version from the latest release tag "${latestTag}".`);
  const [major, minor, patch] = match.slice(1).map(Number);
  switch (kind) {
    case "patch":
      return `${major}.${minor}.${patch + 1}`;
    case "minor":
      return `${major}.${minor + 1}.0`;
    case "major":
      return `${major + 1}.0.0`;
    // Sorts above the latest release and below every possible next one, so whoever
    // installs a test build moves on to the next real release by themselves.
    case "test build":
      return `${major}.${minor}.${patch + 1}-rc.${runNumber}`;
    default:
      throw new Error(`Unknown release kind "${kind}".`);
  }
}

module.exports = { nextVersion };

if (require.main === module) {
  const [latestTag, kind, runNumber] = process.argv.slice(2);
  console.log(nextVersion(latestTag, kind, runNumber));
}
