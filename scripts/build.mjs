import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { defaultBans, domains, matches } from '../dist/extension/bans.js';

cpSync('extension', 'dist/extension', { recursive: true });
const manifest = JSON.parse(readFileSync('extension/manifest.json'));
manifest.host_permissions = matches(domains(defaultBans()));
manifest.content_scripts[0].matches = manifest.host_permissions;
writeFileSync('dist/extension/manifest.json', JSON.stringify(manifest, null, 2));
