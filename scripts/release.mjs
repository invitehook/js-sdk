/**
 * Semantic versions from PR descriptions, as in the invitehook repo (scripts/release.ts there).
 *
 *   node scripts/release.mjs check-pr         PR_BODY, PR_AUTHOR: print the bump; warn (never fail) without a header
 *   node scripts/release.mjs plan <out-dir>   GITHUB_TOKEN, GITHUB_REPOSITORY: the next release of HEAD
 *   node scripts/release.mjs stamp <version>  write the version into the files that ship
 *   node scripts/release.mjs published <npm|jsr> <name> <version>
 *                                             print yes or no; fail when the registry can't say
 *
 * `plan` covers every PR merged since the latest bare X.Y.Z tag that is an ancestor of HEAD, not
 * only the newest one: a run that failed before tagging tagged nothing, so the next green run
 * releases its PRs too. When HEAD already carries a version tag, a run got as far as tagging it:
 * `plan` then resumes that release (resume=true) with the tag's version instead of planning a new
 * one. It writes notes.md into <out-dir> and prints version=, previous=, bump=, range=, missing=
 * and resume= lines for $GITHUB_OUTPUT.
 *
 * The repository holds no release version: the tag is the source of truth, and `stamp` writes it
 * into package.json (both), jsr.json and src/version.ts in CI only, and pins the CDN URLs in the
 * README and llms.txt that ship inside the packages.
 *
 * Plain JS with no dependencies, like the SDK: Node 20+ runs it as is.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** @typedef {"major" | "minor" | "patch"} Bump */
/** @typedef {{ number: number, title: string, body: string | null, author: string }} Pr */

const RANK = { patch: 0, minor: 1, major: 2 };

/** Each header the PR template offers, and the bump it asks for. @type {ReadonlyArray<[string, Bump]>} */
export const HEADERS = [
  ["New Major Release", "major"],
  ["Breaking Change", "minor"],
  ["New Feature", "minor"],
  ["Fixes", "patch"],
  ["Changes", "patch"],
  ["Chores", "patch"],
];

export const FIRST_VERSION = "0.1.0";

/** The bump a PR asks for, or null when its body has none of the headers. Dependabot's is a patch. */
export function bumpOf(body, author) {
  if (author === "dependabot[bot]") return "patch";
  /** @type {Bump | null} */
  let found = null;
  for (const line of (body ?? "").split(/\r?\n/)) {
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const header = HEADERS.find(([name]) => name.toLowerCase() === match[1].toLowerCase());
    if (header && (!found || RANK[header[1]] > RANK[found])) found = header[1];
  }
  return found;
}

/** Lines that sign a PR rather than describe it; they stay out of the release notes. */
const SIGNATURE = [/^🤖 Generated with /, /^https:\/\/claude\.ai\/code\/session_/];

/**
 * What a PR adds to the release notes: only the sections under the version headers, one level
 * down so they sit under the PR's own heading. A test plan or any other section stays out.
 */
export function releaseSections(body) {
  const kept = [];
  let keeping = false;
  for (const line of (body ?? "").split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      keeping = HEADERS.some(([name]) => name.toLowerCase() === heading[1].toLowerCase());
      if (keeping) kept.push(`### ${heading[1]}`);
      continue;
    }
    if (keeping && !SIGNATURE.some((re) => re.test(line.trim()))) kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** @param {Bump[]} bumps */
export function highest(bumps) {
  return bumps.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "patch");
}

const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
export const isVersion = (tag) => SEMVER.test(tag);

/** @param {string | null} previous @param {Bump} bump */
export function nextVersion(previous, bump) {
  if (!previous) return FIRST_VERSION;
  const m = SEMVER.exec(previous);
  if (!m) throw new Error(`not a version: ${previous}`);
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * The PRs a range of main's commits merged, newest first. GitHub lists the PRs each commit belongs
 * to; one counts only when GitHub says that very commit merged it. The commit's subject plays no
 * part: an edited title, a rebase merge or a "(#n)" naming another PR can't add or hide a PR.
 * @param {string[]} shas main's first-parent commits, newest first
 * @param {(sha: string) => Promise<(Pr & { mergeCommitSha: string | null })[]>} pullsOf
 */
export async function mergedPrs(shas, pullsOf) {
  const seen = new Set();
  const prs = [];
  for (const sha of shas) {
    for (const pr of await pullsOf(sha)) {
      if (pr.mergeCommitSha !== sha || seen.has(pr.number)) continue;
      seen.add(pr.number);
      prs.push({ number: pr.number, title: pr.title, body: pr.body, author: pr.author });
    }
  }
  return prs;
}

/**
 * The next release. prs newest first. Unlike the app, the first release has notes too: the PRs
 * that built it.
 * @param {string | null} previous @param {Pr[]} prs
 */
export function plan(previous, prs) {
  const missing = prs.filter((pr) => !bumpOf(pr.body, pr.author)).map((pr) => pr.number);
  const bump = highest(prs.map((pr) => bumpOf(pr.body, pr.author) ?? "patch"));
  const version = nextVersion(previous, bump);
  const numbers = prs.map((pr) => pr.number).sort((a, b) => a - b);
  const range =
    numbers.length === 0 ? "" : numbers.length === 1 ? `#${numbers[0]}` : `#${numbers[0]}..#${numbers.at(-1)}`;
  const sections = prs.map((pr) => `## ${pr.title} (#${pr.number})\n\n${releaseSections(pr.body) || "_No release notes._"}`);
  const head = previous ? `Changes since ${previous}, newest first.` : "First release of the invitehook JavaScript SDK.";
  const notes = [head, ...sections].join("\n\n") + "\n";
  return { version, previous, bump, range, missing, notes };
}

/** The files that carry the version, relative to the repository root. */
export const VERSION_FILES = {
  json: ["packages/invitehook/package.json", "packages/scoped/package.json", "jsr.json"],
  ts: "packages/invitehook/src/version.ts",
  /** Shipped inside the packages: their CDN URLs get pinned to the release. */
  pinned: ["README.md", "llms.txt"],
};

/** Pins every esm.sh URL of the package, bare or already pinned, to `version`. */
export function pinCdn(text, version) {
  return text.replace(/esm\.sh\/invitehook(@[^/\s"'`)]+)?\//g, `esm.sh/invitehook@${version}/`);
}

/** Writes `version` into the files that ship. In CI only: the repository keeps 0.0.0-dev. */
export function stamp(root, version) {
  if (!isVersion(version)) throw new Error(`not a version: ${version}`);
  for (const file of VERSION_FILES.json) {
    const path = join(root, file);
    const json = JSON.parse(readFileSync(path, "utf8"));
    json.version = version;
    writeFileSync(path, JSON.stringify(json, null, 2) + "\n");
  }
  const ts = join(root, VERSION_FILES.ts);
  const source = readFileSync(ts, "utf8");
  const stamped = source.replace(/export const VERSION = "[^"]*";/, `export const VERSION = "${version}";`);
  if (stamped === source && !source.includes(`"${version}"`)) throw new Error(`no VERSION in ${VERSION_FILES.ts}`);
  writeFileSync(ts, stamped);
  for (const file of VERSION_FILES.pinned) {
    const path = join(root, file);
    writeFileSync(path, pinCdn(readFileSync(path, "utf8"), version));
  }
}

/** Where a registry lists a package's versions. */
export function metadataUrl(registry, name) {
  if (registry === "npm") return `https://registry.npmjs.org/${name.replace("/", "%2f")}`;
  if (registry === "jsr") return `https://jsr.io/${name}/meta.json`;
  throw new Error(`unknown registry: ${registry}`);
}

/**
 * Whether `name@version` is on the registry. Fails closed: only a 404 for the whole package or
 * a version list without it counts as "no". Any other answer, or none, throws, so a release
 * never tags or skips on a lookup that didn't work.
 * @param {typeof fetch} fetchImpl
 */
export async function isPublished(registry, name, version, fetchImpl = fetch) {
  const url = metadataUrl(registry, name);
  const res = await fetchImpl(url, { headers: { accept: "application/json" } });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const versions = (await res.json()).versions;
  if (!versions || typeof versions !== "object" || Array.isArray(versions)) throw new Error(`${url} has no version list`);
  return Object.hasOwn(versions, version);
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

/** The newest bare X.Y.Z tag that `ref` contains, or null before the first release. */
function newestTag(ref) {
  const tags = git("tag", "--merged", ref, "--sort=-v:refname").split("\n").filter(isVersion);
  return tags[0] ?? null;
}

/** The release tag on HEAD itself, if a run already tagged it. */
function headTag() {
  return git("tag", "--points-at", "HEAD", "--sort=-v:refname").split("\n").filter(isVersion)[0] ?? null;
}

async function pullsOf(repo, token, sha) {
  const res = await fetch(`https://api.github.com/repos/${repo}/commits/${sha}/pulls`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for the PRs of ${sha}`);
  return (await res.json()).map((pr) => ({
    number: pr.number,
    title: pr.title,
    body: pr.body,
    author: pr.user.login,
    mergeCommitSha: pr.merged_at ? pr.merge_commit_sha : null,
  }));
}

async function main(argv) {
  const [command, ...args] = argv;
  if (command === "check-pr") {
    const bump = bumpOf(process.env.PR_BODY, process.env.PR_AUTHOR);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    const text = bump
      ? `This PR asks for a **${bump}** release.`
      : `This PR's description has no version header (${HEADERS.map(([h]) => `\`## ${h}\``).join(", ")}). It will be released as a **patch**.`;
    if (!bump) process.stdout.write(`::warning title=No version header::${text.replaceAll("*", "").replaceAll("`", "")}\n`);
    process.stdout.write(text + "\n");
    if (summary) appendFileSync(summary, text + "\n");
    return;
  }
  if (command === "plan") {
    const outDir = resolve(args[0] ?? "");
    const repo = process.env.GITHUB_REPOSITORY;
    const token = process.env.GITHUB_TOKEN;
    if (!args[0] || !repo || !token) throw new Error("usage: GITHUB_TOKEN=… GITHUB_REPOSITORY=… release.mjs plan <out-dir>");
    // HEAD already tagged: a run released it, maybe only in part. Resume that release, with the
    // same version and notes, rather than plan a new one.
    const resumed = headTag();
    const hasParent = git("rev-list", "--count", "HEAD") !== "1";
    const previous = resumed ? (hasParent ? newestTag("HEAD^") : null) : newestTag("HEAD");
    // First parent: main's own commits, not the commits inside a merged branch.
    const shas = git("log", "--first-parent", "--format=%H", previous ? `${previous}..HEAD` : "HEAD").split("\n").filter(Boolean);
    const prs = await mergedPrs(shas, (sha) => pullsOf(repo, token, sha));
    const result = { ...plan(previous, prs), ...(resumed ? { version: resumed } : {}) };
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "notes.md"), result.notes);
    process.stdout.write(
      [
        `version=${result.version}`,
        `previous=${result.previous ?? ""}`,
        `bump=${result.bump}`,
        `range=${result.range}`,
        `missing=${result.missing.map((n) => `#${n}`).join(" ")}`,
        `resume=${resumed ? "true" : "false"}`,
      ].join("\n") + "\n",
    );
    return;
  }
  if (command === "stamp") {
    stamp(resolve(dirname(fileURLToPath(import.meta.url)), ".."), args[0] ?? "");
    process.stdout.write(`stamped ${args[0]}\n`);
    return;
  }
  if (command === "published") {
    const [registry, name, version] = args;
    if (!registry || !name || !isVersion(version ?? "")) throw new Error("usage: release.mjs published <npm|jsr> <name> <version>");
    process.stdout.write((await isPublished(registry, name, version)) ? "yes\n" : "no\n");
    return;
  }
  throw new Error("usage: release.mjs check-pr | plan <out-dir> | stamp <version> | published <npm|jsr> <name> <version>");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
