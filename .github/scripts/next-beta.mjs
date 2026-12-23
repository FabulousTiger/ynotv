// Usage: node .github/scripts/next-beta.mjs [remote, default origin]   (prints N for "base-beta.N")
// Beta numbers count per base version: 1 for a new base, else the highest existing
// v<base>-beta.N tag + 1, so a number never repeats or goes down.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function nextBetaNumber(base, tagNames) {
  const prefix = `v${base}-beta.`;
  let max = 0;
  for (const raw of tagNames) {
    const tag = raw.replace(/^refs\/tags\//, '').replace(/\^\{\}$/, '');
    if (!tag.startsWith(prefix)) continue;
    const rest = tag.slice(prefix.length);
    if (!/^\d+$/.test(rest)) continue;
    max = Math.max(max, Number(rest));
  }
  return max + 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const conf = JSON.parse(readFileSync('packages/app/src-tauri/tauri.conf.json', 'utf8'));
  const base = String(conf.version).split('-')[0];
  const out = execFileSync('git', ['ls-remote', '--tags', process.argv[2] ?? 'origin',`refs/tags/v${base}-beta.*`], { encoding: 'utf8' });
  const tags = out.split('\n').map((line) => line.split('\t')[1]).filter(Boolean);
  console.log(nextBetaNumber(base, tags));
}
