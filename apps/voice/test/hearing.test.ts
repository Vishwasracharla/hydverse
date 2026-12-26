import { VOICE_EXIT, voiceGain } from '@hydverse/protocol';
import { describe, expect, it } from 'vitest';
import { Hearing, type Place } from '../src';

const at = (x: number, y = 0): Place => ({ x, y, z: 0 });
const places = (all: Record<string, Place>) => new Map(Object.entries(all));

describe('loudness', () => {
  it('is full to 3 m, silent from 25 m and only falls in between', () => {
    expect(voiceGain(0)).toBe(1);
    expect(voiceGain(3)).toBe(1);
    expect(voiceGain(VOICE_EXIT)).toBe(0);
    expect(voiceGain(400)).toBe(0);
    for (let d = 3; d < 25; d += 0.5) expect(voiceGain(d + 0.5)).toBeLessThan(voiceGain(d));
  });
});

describe('who can hear whom', () => {
  const setup = () => {
    const changes: string[] = [];
    const h = new Hearing((l, s, on) => changes.push(`${l}${on ? '+' : '-'}${s}`));
    return { h, changes };
  };

  it('starts at 23 m and stops at 25 m', () => {
    const { h, changes } = setup();
    h.update(places({ a: at(0), b: at(23.1) }));
    expect(h.allowed('b', 'a')).toBe(false);
    h.update(places({ a: at(0), b: at(23) }));
    expect(h.allowed('b', 'a')).toBe(true);
    h.update(places({ a: at(0), b: at(24.9) }));
    expect(h.allowed('b', 'a')).toBe(true);
    h.update(places({ a: at(0), b: at(25) }));
    expect(h.allowed('b', 'a')).toBe(false);
    h.update(places({ a: at(0), b: at(24) }));
    expect(h.allowed('b', 'a')).toBe(false);
    expect(changes).toEqual(['a+b', 'b+a', 'a-b', 'b-a']);
  });

  it('counts height, so someone under the bridge is further away', () => {
    const { h } = setup();
    h.update(places({ a: at(0, 0), b: at(20, 20) }));
    expect(h.allowed('b', 'a')).toBe(false);
  });

  it('stops for a missing or broken position', () => {
    const { h } = setup();
    h.update(places({ a: at(0), b: at(5) }));
    h.update(places({ b: at(5) }));
    expect(h.allowed('b', 'a')).toBe(false);
    h.update(places({ a: at(0), b: at(5) }));
    expect(h.allowed('b', 'a')).toBe(true);
    h.update(places({ a: at(NaN), b: at(5) }));
    expect(h.allowed('b', 'a')).toBe(false);
    expect(h.allowed('a', 'b')).toBe(false);
  });

  it('blocks both ways and mutes one way, at once', () => {
    const { h } = setup();
    h.update(places({ a: at(0), b: at(5) }));
    h.mute('a', 'b', true);
    expect([h.allowed('a', 'b'), h.allowed('b', 'a')]).toEqual([false, true]);
    h.mute('a', 'b', false);
    expect(h.allowed('a', 'b')).toBe(true);
    h.block('a', 'b', true);
    expect([h.allowed('a', 'b'), h.allowed('b', 'a')]).toEqual([false, false]);
    // The blocked person cannot undo it.
    h.block('b', 'a', false);
    expect(h.allowed('b', 'a')).toBe(false);
    h.block('a', 'b', false);
    expect(h.allowed('b', 'a')).toBe(true);
  });
});
