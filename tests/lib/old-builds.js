/* Every build that has been live since customers' readings started to be kept, and its files as they were, read from the repository's history.
 * When a build goes live, add its commit here (newest last): the upgrade tests then protect the data it saves, for good. */
'use strict';
const { execFileSync } = require('child_process'), path = require('path'), fs = require('fs'), os = require('os');
const ROOT = path.resolve(__dirname, '..', '..');
const BUILDS = [
  { name: 'Dec 24', commit: '3ed0e36' }, { name: 'Build 3', commit: 'c9a229f' }, { name: 'Build 3.1.1', commit: 'e3bf52b' }, { name: 'Build 3.3', commit: '1ec8fcd' },
  { name: 'Build 3.4.1', commit: '94d996c' }, { name: 'Build 3.5', commit: '4dc92f5' }, { name: 'Build 3.6', commit: '14904ba' }, { name: 'Build 3.7', commit: 'fda0f0e' }];
const git = (...a) => execFileSync('git', a, { cwd: ROOT, maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
/** A file of an old build as text, or null when that build had none. Throws when the history isn't here (a shallow clone). */
function read(commit, file) {
  try { git('cat-file', '-e', commit + '^{commit}'); } catch (e) { throw new Error(`Commit ${commit} is not in this copy of the repository. Get the whole history: git fetch --unshallow`); }
  try { return git('show', `${commit}:${file}`).toString(); } catch (e) { return null; }
}
/** The whole site of an old build, unpacked in a folder of its own. */
function unpack(commit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ace-${commit}-`)), tar = path.join(dir, '..', path.basename(dir) + '.tar');
  fs.writeFileSync(tar, git('archive', commit)); execFileSync('tar', ['-xf', tar, '-C', dir]); fs.unlinkSync(tar); return dir;
}
module.exports = { BUILDS, read, unpack, ROOT };
