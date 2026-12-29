// dist/ -> release/meridian.zip. The core unpacks the archive as is, or strips a single top folder.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
rmSync('release', { recursive: true, force: true }); mkdirSync('release');
execFileSync('zip', ['-qr9', '../release/meridian.zip', '.'], { cwd: 'dist', stdio: 'inherit' });
