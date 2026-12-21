// A checkout binds the private object digest and download name together.
// Only include historical releases that were actually offered in production.
export const file = "HotLens-EV-Reporting-Guide-2026-12-21.zip";
const previous = "HotLens-EV-Reporting-Guide-2026-12-17.zip";
const previousHash = "a99c4bcc11958e98c7c8815dcbadac800dd978158308e9d2e2cac5b7282018a4";

export function matchesEdition(env, record) {
  if (!env.EV_SHA256) return false;
  if (env.WAFFO_MODE === "test") return record.sha256 === env.EV_SHA256;
  return env.WAFFO_MODE === "prod" && (
    (record.file === file && record.sha256 === env.EV_SHA256 && record.sha256 !== previousHash) ||
    (record.file === previous && record.sha256 === previousHash)
  );
}
