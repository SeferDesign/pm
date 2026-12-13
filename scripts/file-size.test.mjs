// A file this long is more than one thing. The JavaScript is held to 600 lines by ESLint (eslint.config.js); this holds the Rust of the CLI
// and the Swift of the Apple app to 900, so a file is split before it becomes the next args.rs (which was 1,100 lines). Generated files and
// tests are left out. A file over the limit is split by what it holds (see cli/src/args/ and apple/PM/UI/ProjectScreens.swift for how).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const limit = 900;
const places = [['cli/src', '.rs'], ['apple/PM', '.swift']];

function* files(directory, extension) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* files(full, extension);
    else if (entry.name.endsWith(extension)) yield full;
  }
}

test(`no Rust or Swift source file is over ${limit} lines`, () => {
  const tooLong = [];
  for (const [place, extension] of places) {
    for (const file of files(path.join(root, place), extension)) {
      // The Rust tests live in files of their own, named for what they test (main_tests.rs, contract_tests.rs).
      if (/_tests?\.rs$/.test(file)) continue;
      const lines = fs.readFileSync(file, 'utf8').split('\n').length;
      if (lines > limit) tooLong.push(`${path.relative(root, file)}: ${lines} lines`);
    }
  }
  assert.deepEqual(tooLong, [], `Split these by what they hold:\n${tooLong.join('\n')}`);
});
