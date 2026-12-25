// oxlint-disable-next-line effecttsgo/node-builtin-import -- Build configs resolve the tag before an Effect runtime exists.
import * as NodeChildProcess from "node:child_process";

import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";

export const releasePackageFiles = [
  "apps/server/package.json",
  "apps/desktop/package.json",
  "apps/web/package.json",
  "packages/contracts/package.json",
] as const;

const RELEASE_TAG = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const STABLE_RELEASE_TAG = /^v(\d+\.\d+\.\d+)$/;

function taggedVersion(tag: string): string | null {
  const version = RELEASE_TAG.exec(tag.trim())?.[1];
  return version !== undefined && parseSemver(version) !== null ? version : null;
}

function nearestReachableReleaseVersion(
  git: (...args: ReadonlyArray<string>) => string,
): string | null {
  return taggedVersion(
    git(
      "describe",
      "--tags",
      "--abbrev=0",
      "--match",
      "v[0-9]*.[0-9]*.[0-9]*",
      "--match",
      "v[0-9]*.[0-9]*.[0-9]*-*",
    ),
  );
}

function newestReleaseTagOnHead(
  git: (...args: ReadonlyArray<string>) => string,
): string | null | undefined {
  const tags = git("tag", "--points-at", "HEAD")
    .split("\n")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
  const stable = tags
    .map((tag) => STABLE_RELEASE_TAG.exec(tag)?.[1])
    .filter((version): version is string => version !== undefined);
  if (stable.length > 0) {
    const first = stable[0]!;
    // A stable release and its nightly tag can share a commit. Only genuinely different
    // stable releases on one commit are ambiguous.
    return stable.every((version) => version === first) ? first : undefined;
  }
  const prereleases = tags
    .map(taggedVersion)
    .filter((version): version is string => version !== null);
  if (prereleases.length === 0) return null;
  const first = prereleases[0]!;
  return prereleases.every((version) => compareSemverVersions(version, first) === 0)
    ? first
    : undefined;
}

/**
 * A release is tagged on the commit it was built from, and the manifest bump lands on main
 * afterwards, so source at `vX.Y.Z` still carries the previous version. Server, web and desktop
 * builds must all resolve through here, or a fork's stale manifest reports an older version.
 */
export function resolveTaggedSourceVersion(repoRoot: string, manifestVersion: string): string {
  const git = (...args: ReadonlyArray<string>) =>
    NodeChildProcess.execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", stdio: "pipe" });

  try {
    // Release jobs and the desktop packager write the version they build into the manifests.
    git("diff", "--quiet", "HEAD", "--", ...releasePackageFiles);
  } catch {
    // No Git, a source archive, or edited manifests: the manifest is the version.
    return manifestVersion;
  }

  try {
    // A release commit's exact tag is the source of truth. Off that commit, fall back to the
    // nearest reachable release tag so forks do not report a stale manifest version.
    const exact = newestReleaseTagOnHead(git);
    if (exact === undefined) return manifestVersion;
    const taggedVersion = exact ?? nearestReachableReleaseVersion(git);
    if (taggedVersion !== null && compareSemverVersions(taggedVersion, manifestVersion) > 0) {
      return taggedVersion;
    }
  } catch {
    // No Git or no reachable tag: the manifest is the version.
  }
  return manifestVersion;
}
