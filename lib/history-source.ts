/** Deployment history is written by GitHub Actions on main, not by preview builds.
 * A deployed Next.js server must never silently read a stale bundled JSON file.
 * Explicit repository/branch overrides remain supported; unconfigured development
 * continues to use local files.
 */
type HistoryEnvironment = Readonly<Record<string, string | undefined>>;
export type HistorySource = { kind: "local" } | { kind: "github"; repository: string; branch: string };
const DEFAULT_REPOSITORY = "ChrisZyy3/polymarket-auto-redeem-position";

export function resolveHistorySource(env: HistoryEnvironment = process.env): HistorySource {
  const configured = env.GITHUB_REPOSITORY?.trim();
  const deployed = env.VERCEL === "1" || !!env.VERCEL_ENV || env.NODE_ENV === "production";
  if (!configured && !deployed) return { kind: "local" };
  const repository = configured || DEFAULT_REPOSITORY;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error("Invalid history repository");
  }
  return { kind: "github", repository, branch: env.GITHUB_HISTORY_BRANCH?.trim() || "main" };
}
