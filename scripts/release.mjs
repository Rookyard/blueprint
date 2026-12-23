/**
 * Puts a version on GitHub as a draft, which only people who can write to the repository see. Someone
 * reads it through and presses Publish: nothing here ever does. Used by .github/workflows/release.yml.
 *
 *   node scripts/release.mjs begin         makes the draft, or finds the one that's there
 *   node scripts/release.mjs add windows   checks what's in release/ and sends it, in place of the old files
 *   node scripts/release.mjs add mac
 *   node scripts/release.mjs check         says what's in the draft and what's missing
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const folder = process.env.RELEASE_FOLDER ?? path.join(root, 'release');
const read = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const { version, productName: name } = read('package.json');
const tag = `v${version}`;
const repository = process.env.GITHUB_REPOSITORY;
const releases = `repos/${repository}/releases`;

/** What people need from each system. The first word is what to call it when it's missing. */
const WANTED = {
  windows: {
    'the installer': new RegExp(`^${name}-Setup-.+-x64\\.exe$`),
    'the zip': /-Portable-.+-x64\.zip$/,
    'latest.yml': /^latest\.yml$/,
  },
  mac: {
    'the disk image for Apple silicon': /-arm64\.dmg$/,
    'the disk image for Intel': /-x64\.dmg$/,
    'the zip for Apple silicon': /-arm64.*\.zip$/,
    'the zip for Intel': /^(?!.*(Portable|arm64)).+\.zip$/,
    'latest-mac.yml': /^latest-mac\.yml$/,
  },
};

const [command, system] = process.argv.slice(2);
if (command === 'begin') begin();
else if (command === 'add' && WANTED[system]) add();
else if (command === 'check') check();
else stop('Say begin, add windows, add mac or check.');

function begin() {
  const { GITHUB_REF_TYPE, GITHUB_REF_NAME, GITHUB_SHA } = process.env;
  if (GITHUB_REF_TYPE === 'tag' && GITHUB_REF_NAME !== tag)
    stop(`The tag is ${GITHUB_REF_NAME} and package.json says ${version}.`);
  if (read('package-lock.json').version !== version)
    stop('package-lock.json has another version. Run npm install once.');
  const file = path.join(root, `docs/releases/${version}.md`);
  if (!existsSync(file)) stop(`Write docs/releases/${version}.md first. The app shows it after the update.`);

  const words = { tag_name: tag, name: `${name} ${version}`, body: readFileSync(file, 'utf8'), draft: true };
  const old = find();
  if (old && !old.draft) stop(`${version} is out already. Raise the number in package.json.`);
  const send = (fields) =>
    gh(['api', '-X', old ? 'PATCH' : 'POST', old ? `${releases}/${old.id}` : releases, '--input', '-'], {
      input: JSON.stringify(fields),
      mayFail: true,
    });
  // The tag is made on this commit when someone publishes. GitHub sometimes refuses to promise that for
  // a branch with changed workflows, and then the draft goes on the main branch.
  const made = send({ ...words, target_commitish: GITHUB_SHA }) ?? send(words) ?? stop('No draft was made.');
  say(`Draft: ${JSON.parse(made).html_url}`);
}

function add() {
  const files = readdirSync(folder).filter((file) => /\.(exe|zip|dmg|blockmap)$|^latest.*\.yml$/.test(file));
  if (files.length === 0) stop('Nothing in release/.');
  // What did come out is sent anyway. The app never hears of it, because the wrong list stays here.
  const problems = missingFrom(system, files).map((what) => `Not in release/: ${what}.`);
  for (const feed of files.filter((file) => file.endsWith('.yml'))) {
    const wrong = checkFeed(feed);
    if (!wrong) continue;
    problems.push(wrong);
    files.splice(files.indexOf(feed), 1);
  }
  // The one the app reads goes last, so it never names a file that isn't there yet.
  const order = files.sort((a, b) => Number(a.endsWith('.yml')) - Number(b.endsWith('.yml')));
  for (const file of order) {
    say(`${file}, ${mb(statSync(path.join(folder, file)).size)}`);
    const send = () =>
      gh(['release', 'upload', tag, path.join(folder, file), '--clobber', '--repo', repository], {
        mayFail: true,
      });
    // A hundred megabytes sometimes get stuck on the way.
    if ((send() ?? send() ?? send()) === null) stop(`${file} didn't arrive.`);
  }
  if (problems.length > 0) stop(problems.join('\n'));
}

/** What's wrong with it. The app throws a download away when it isn't exactly what this file says. */
function checkFeed(feed) {
  const text = readFileSync(path.join(folder, feed), 'utf8');
  if (!text.includes(`version: ${version}\n`)) return `${feed} is for another version.`;
  const listed = [...text.matchAll(/- url: (\S+)\n\s+sha512: (\S+)(?:\n\s+size: (\d+))?/g)];
  if (listed.length === 0) return `${feed} lists nothing.`;
  for (const [, url, sum, size] of listed) {
    const file = path.join(folder, decodeURIComponent(url));
    if (!existsSync(file)) return `${feed} names ${url}, which isn't there.`;
    const bytes = readFileSync(file);
    const same = size === undefined || bytes.length === Number(size);
    if (!same || createHash('sha512').update(bytes).digest('base64') !== sum)
      return `${url} isn't what ${feed} says it is.`;
  }
  return null;
}

function check() {
  const draft = find() ?? stop(`There's no draft for ${version}.`);
  const began = Date.parse(process.env.RUN_BEGAN ?? '') || 0;
  const files = draft.assets.filter((file) => file.state === 'uploaded');
  const old = files.filter((file) => Date.parse(file.updated_at) < began).map((file) => file.name);
  const names = files.map((file) => file.name);
  const missing = Object.keys(WANTED).flatMap((each) =>
    missingFrom(each, names).map((what) => `${each === 'mac' ? 'macOS' : 'Windows'}: ${what}`),
  );
  const lines = [
    `## [${draft.name}](${draft.html_url}), a draft`,
    '',
    ...files.map((file) => `- [${file.name}](${file.browser_download_url}), ${mb(file.size)}`),
    ...(missing.length > 0 ? ['', '**Missing**', ...missing.map((what) => `- ${what}`)] : []),
    ...(old.length > 0 ? ['', '**From an earlier run**', ...old.map((what) => `- ${what}`)] : []),
    '',
    'Only people who can write to the repository see it, until someone presses Publish.',
  ];
  say(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  if (missing.length > 0 || old.length > 0) process.exit(1);
}

function missingFrom(which, names) {
  return Object.entries(WANTED[which])
    .filter(([, pattern]) => !names.some((file) => pattern.test(file)))
    .map(([what]) => what);
}
/** Drafts have no tag yet, so asking for one by its tag doesn't find them. */
function find() {
  const all = JSON.parse(gh(['api', `${releases}?per_page=100`]));
  const mine = all.filter((release) => release.tag_name === tag);
  return mine.find((release) => !release.draft) ?? mine[0];
}
function gh(args, { input, mayFail = false } = {}) {
  const done = spawnSync('gh', args, { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  if (done.status === 0) return done.stdout;
  console.error(done.error?.message ?? done.stderr.trim());
  return mayFail ? null : process.exit(1);
}
function mb(bytes) {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
function say(text) {
  console.log(text);
}
function stop(why) {
  console.error(why);
  process.exit(1);
}
