import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { loadPet, buildPet } from '../scripts/build-pet.mjs';
import { GROUNDS, SNOW, TUFT, groundName, tuftPixels } from '../shell/src/player/grass.mjs';
import { AGENT_DIR, tempDir } from './helpers.mjs';

/** What lies under a grazing pet: grass, snow or nothing (`pets.ground`). */

const main = fs.readFileSync(path.join(AGENT_DIR, 'shell', 'src', 'main.js'), 'utf8');

describe('the ground under a grazing pet', () => {
  test('grass is still the default, for a missing or unknown name', () => {
    for (const name of [undefined, null, '', 'lava', 'toString']) assert.equal(groundName(name), 'grass', String(name));
    for (const name of ['grass', 'snow', 'none']) assert.equal(groundName(name), name);
    assert.deepEqual([...tuftPixels(2).data], [...tuftPixels(2, false, 'grass').data]);
  });
  test('snow is the same size as the grass, in its own colours, and mirrors', () => {
    assert.deepEqual([SNOW.length, ...new Set(SNOW.map((r) => r.length))], [TUFT.length, TUFT[0].length]);
    for (const { rows, colours } of Object.values(GROUNDS)) for (const c of rows.join('')) assert.ok(c === '.' || colours[c], c);
    const a = tuftPixels(1, false, 'snow');
    const b = tuftPixels(1, true, 'snow');
    assert.notDeepEqual([...a.data], [...tuftPixels(1).data]);
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) assert.deepEqual([...a.data.slice((y * a.w + x) * 4, (y * a.w + x) * 4 + 4)], [...b.data.slice((y * a.w + (a.w - 1 - x)) * 4, (y * a.w + (a.w - 1 - x)) * 4 + 4)]);
  });
  test('the webview takes the ground from the shell, and draws nothing for "none"', () => {
    assert.match(main, /const ground = groundName\(display\.ground\);\s*if \(ground === 'none'\) return \{ grazeFront: 0, tuft: null \};/);
    assert.match(main, /function stepGrass\(entry, now\) \{\s*if \(!pet\.tuft\) return false;/);
    assert.match(main, /if \(!pet\.tuft \|\| !g /);
  });
  test('pet.json may name a ground, which the build pins; anything else is refused', () => {
    const dir = tempDir('ground-');
    fs.cpSync(path.join(AGENT_DIR, 'pets', 'bellwether'), path.join(dir, 'bellwether'), { recursive: true });
    const file = path.join(dir, 'bellwether', 'pet.json');
    const pet = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal('ground' in buildPet('bellwether', dir).pin, false, 'no ground, no pin entry: pins are unchanged');
    fs.writeFileSync(file, JSON.stringify({ ...pet, ground: 'snow' }));
    assert.equal(buildPet('bellwether', dir).pin.ground, 'snow');
    fs.writeFileSync(file, JSON.stringify({ ...pet, ground: 'lava' }));
    assert.throws(() => loadPet('bellwether', dir), /"ground" must be/);
  });
});
