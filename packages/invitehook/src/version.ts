/**
 * The SDK's own version, sent as part of the User-Agent on the server. Kept equal to package.json
 * by a test. The repository holds 0.0.0-dev: the release workflow stamps the real version in CI
 * (scripts/release.mjs stamp).
 */
export const VERSION = "0.0.0-dev";
