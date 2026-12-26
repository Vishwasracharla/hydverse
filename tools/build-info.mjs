import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);

/** Short commit, for people. */
export function buildId() {
  // Set in container images, which have no git history.
  if (process.env.BUILD_ID) return process.env.BUILD_ID;
  try {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', cwd: fileURLToPath(root) }).trim();
    return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain') ? '-dirty' : '');
  } catch {
    return 'unknown';
  }
}

/** Hash of everything both sides must agree on for prediction to work. */
export function simHash() {
  const hash = createHash('sha256');
  for (const dir of ['packages/sim/src/', 'packages/protocol/src/']) {
    for (const name of readdirSync(new URL(dir, root)).sort()) hash.update(name).update(readFileSync(new URL(dir + name, root)));
  }
  return hash.digest('hex').slice(0, 12);
}
