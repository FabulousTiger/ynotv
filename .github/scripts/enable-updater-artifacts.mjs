// Turns on signed updater artifacts (and with them latest.json) when the signing
// key is available. Builds without it keep the default and still succeed.
import { readFileSync, writeFileSync } from 'node:fs';

const confPath = process.argv[2] ?? 'packages/app/src-tauri/tauri.conf.json';

if (process.env.TAURI_SIGNING_PRIVATE_KEY) {
  const conf = JSON.parse(readFileSync(confPath, 'utf8'));
  conf.bundle.createUpdaterArtifacts = true;
  writeFileSync(confPath, JSON.stringify(conf, null, 2) + '\n');
  console.log('Updater artifacts enabled');
} else {
  console.log('::warning::No signing key: this release will not be offered by the in-app updater');
}
