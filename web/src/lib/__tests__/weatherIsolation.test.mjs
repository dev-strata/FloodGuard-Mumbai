import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC_ROOT = path.resolve(process.cwd(), 'src');

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('WeatherLocationContext is isolated from risk, route, map, hospital, ward, report, and history modules', () => {
  const files = walkFiles(SRC_ROOT);
  const offenders = [];
  for (const file of files) {
    const rel = path.relative(SRC_ROOT, file).replaceAll('\\', '/');
    if (rel.startsWith('lib/__tests__/') || rel === 'lib/weatherLocationContext.tsx' || rel === 'components/citizen/CitizenWeatherTab.tsx' || rel === 'components/citizen/CitizenWorkspace.tsx') {
      continue;
    }
    const content = fs.readFileSync(file, 'utf8');
    if (content.includes('weatherLocationContext')) {
      offenders.push(rel);
    }
  }
  assert.deepEqual(offenders, [], `Unexpected imports of weatherLocationContext: ${offenders.join(', ')}`);
});
