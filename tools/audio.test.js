import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { EngineSynth } from '../src/engine-synth.js';
import { Drivetrain } from '../src/drivetrain.js';

const SR = 48000;
const render = (options, rpm, load, seconds = 1.5) => {
  const synth = new EngineSynth(SR, options);
  const out = new Float32Array(SR * seconds);
  for (let i = 0; i < out.length; i += 128) synth.process(out.subarray(i, i + 128), rpm, load);
  return out.subarray(SR * 0.5);
};
const rms = (s) => Math.sqrt(s.reduce((a, v) => a + v * v, 0) / s.length);
const level = (s, hz) => {
  let re = 0, im = 0;
  s.forEach((v, i) => { re += v * Math.cos((2 * Math.PI * hz * i) / SR); im += v * Math.sin((2 * Math.PI * hz * i) / SR); });
  return (2 * Math.hypot(re, im)) / s.length;
};

test('o motor soa na frequência de explosão certa, sem estourar', () => {
  for (const [cylinders, character] of [[4, 'inline'], [4, 'boxer'], [6, 'boxer'], [6, 'inline'], [8, 'v8']]) {
    for (const [rpm, load] of [[850, 0], [3000, 1], [6500, 1]]) {
      const s = render({ cylinders, character }, rpm, load);
      const fire = (rpm / 120) * cylinders;
      const peak = s.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
      console.log(`  ${cylinders} ${character} ${rpm}rpm: ${fire.toFixed(0)}Hz nível ${level(s, fire).toFixed(3)}, meia ordem ${level(s, fire / 2).toFixed(3)}, entre ${level(s, fire * 0.77).toFixed(4)}, rms ${rms(s).toFixed(3)}, pico ${peak.toFixed(2)}`);
      assert.ok(s.every(Number.isFinite));
      assert.ok(peak < 1 && rms(s) > 0.02);
      assert.ok(level(s, fire) > level(s, fire * 0.77) * 4);
    }
  }
});

test('acelerar deixa o som mais forte', () => {
  assert.ok(rms(render({}, 3000, 1)) > rms(render({}, 3000, 0)) * 1.3);
});

test('sobe todas as marchas sem ficar trocando de volta', () => {
  for (const gears of [3, 4, 5, 7]) {
    const d = new Drivetrain({ gears, redline: 6000 }, 60);
    const log = [];
    let v = 0;
    for (let t = 0; t < 60; t += 1 / 60) {
      v = Math.min(60, v + (8 * (1 - v / 61)) / 60);
      const before = d.gear;
      d.update(1 / 60, v, 1);
      if (d.gear !== before) log.push(d.gear);
      assert.ok(d.rpm <= 6000 && d.rpm >= 800);
    }
    assert.deepEqual(log, Array.from({ length: gears - 1 }, (_, i) => i + 2));
    for (let t = 0; t < 30; t += 1 / 60) d.update(1 / 60, (v = Math.max(0, v - 8 / 60)), 0);
    assert.equal(d.gear, 1);
    assert.ok(Math.abs(d.rpm - 850) < 5);
  }
});

// WAV=pasta npm test  ->  grava uma arrancada de cada motor para ouvir
if (process.env.WAV) {
  for (const [name, engine, top] of [['fusca', { cylinders: 4, character: 'boxer', idle: 800, redline: 4600, gears: 4 }, 43], ['v8', { cylinders: 8, character: 'v8', idle: 900, redline: 8000, gears: 7 }, 100]]) {
    const d = new Drivetrain(engine, top), synth = new EngineSynth(SR, engine), out = new Float32Array(SR * 12);
    let v = 0;
    for (let i = 0; i < out.length; i += 128) {
      const t = i / SR, on = t > 1 && t < 9 ? 1 : 0;
      v = Math.max(0, v + (on ? 7 * (1 - v / top) : -6) * (128 / SR));
      d.update(128 / SR, v, on);
      synth.process(out.subarray(i, i + 128), d.rpm, d.load);
    }
    const b = Buffer.alloc(44 + out.length * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + out.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(out.length * 2, 40);
    out.forEach((s, i) => b.writeInt16LE(Math.round(s * 32000), 44 + i * 2));
    writeFileSync(`${process.env.WAV}/${name}.wav`, b);
  }
}
