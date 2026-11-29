import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');

const generatedTargets = ['.next', 'tsconfig.tsbuildinfo'];

for (const relTarget of generatedTargets) {
  const targetPath = path.join(webRoot, relTarget);
  try {
    fs.rmSync(targetPath, { recursive: true, force: true });
  } catch (err) {
    console.error(`Failed to remove generated build artifact ${relTarget}:`, err);
    process.exit(1);
  }
}
