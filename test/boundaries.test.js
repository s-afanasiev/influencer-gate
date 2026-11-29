// test/boundaries.test.js — греп-замки границ незнания (П9, П30, П46, app-frame-canon.md §2)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function collectJs(dir) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) return [];
  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const p = path.join(full, entry.name);
    if (entry.isDirectory()) out.push(...collectJs(path.relative(ROOT, p)));
    else if (entry.name.endsWith('.js')) out.push(p);
  }
  return out;
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function assertClean(dir, forbiddenPatterns, label) {
  const hits = [];
  for (const file of collectJs(dir)) {
    const code = stripComments(fs.readFileSync(file, 'utf8'));
    for (const pattern of forbiddenPatterns) {
      if (pattern.test(code)) hits.push(`${path.relative(ROOT, file)} нарушил ${pattern}`);
    }
  }
  assert.deepEqual(hits, [], `${label}: найдены нарушения границ`);
}

test('frame/ не знает домена, транспорта, Date и setTimeout', () => {
  assertClean('frame', [
    /\b(radar|deals|envoy|influencer|telegram|hikerapi)\b/i,
    /require\(['"][^'"]*transport/,
    /\bnew Date\b|\bDate\.now\b|\bsetTimeout\b|\bsetInterval\b/,
  ], 'frame/');
});

test('территории не знают process-tree, транспорта, world/, Date, Math.random, process.env, fetch', () => {
  for (const dir of ['radar', 'deals', 'envoy', 'team']) {
    assertClean(dir, [
      /frame\/process-tree/,
      /require\(['"][^'"]*(transport|world)\//,
      /\bnew Date\b|\bDate\.now\b|\bMath\.random\b|\bprocess\.env\b|\bfetch\(/,
    ], dir);
  }
});

test('территории не импортируют друг друга напрямую (П28)', () => {
  assertClean('radar', [/require\(['"][^'"]*(deals|envoy|team)/], 'radar → сосед');
  assertClean('deals', [/require\(['"][^'"]*(radar|envoy|team)/], 'deals → сосед');
  assertClean('envoy', [/require\(['"][^'"]*(radar|deals|team)/], 'envoy → сосед');
  assertClean('team', [/require\(['"][^'"]*(radar|deals|envoy)/], 'team → сосед');
});

test('transport/ не знает домена и process-tree', () => {
  assertClean('transport', [
    /require\(['"][^'"]*(radar|deals|envoy|team|frame\/process-tree)/,
  ], 'transport/');
});

test('world/ не знает доменных территорий', () => {
  assertClean('world', [
    /require\(['"][^'"]*(radar|deals|envoy|team)/,
  ], 'world/');
});
