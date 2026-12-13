import { cpSync } from 'node:fs';

cpSync('extension', 'dist/extension', { recursive: true });
