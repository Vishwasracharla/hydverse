import { VOICE_RANGE, VOICE_STYLES, voiceGain } from '@hydverse/protocol';
import { describe, expect, it } from 'vitest';
import { Hearing, type Place } from '../src';

const at = (x: number, y = 0): Place => ({ x, y, z: 0 });
const places = (all: Record<string, Place>) => new Map(Object.entries(all));

describe('loudness', () => {
  it('whispers to 3 m, talks to 20 m and shouts to 40 m', () => {
    expect(VOICE_RANGE).toEqual({ whisper: 3, normal: 20, shout: 40 });
  });
  it.each(VOICE_STYLES)('%s is full close by, silent at its range and only falls in between', (style) => {
    const range = VOICE_RANGE[style];
    expect(voiceGain(0, style)).toBe(1);
    expect(voiceGain(range * 0.15, style)).toBe(1);
    expect(voiceGain(range, style)).toBe(0);
    expect(voiceGain(400, style)).toBe(0);
    for (let d = 0.15; d < 0.99; d += 0.05) expect(voiceGain(range * (d + 0.05), style)).toBeLessThan(voiceGain(range * d, style));
  });
});

describe('who can hear whom', () => {
  const setup = () => {
    const changes: string[] = [];
    const h = new Hearing((l, s, on) => changes.push(`${l}${on ? '+' : '-'}${s}`));
    return { h, changes };
  };

  it('follows the speaker, not the listener, when someone whispers or shouts', () => {
    const { h } = setup();
    h.update(places({ a: at(0), b: at(10) }));
    h.setStyle('a', 'whisper');
    expect([h.allowed('b', 'a'), h.allowed('a', 'b')]).toEqual([false, true]);
    h.update(places({ a: at(0), b: at(2.5) }));
    expect(h.allowed('b', 'a')).toBe(true);
    h.setStyle('a', 'shout');
    h.update(places({ a: at(0), b: at(36) }));
    expect([h.allowed('b', 'a'), h.allowed('a', 'b')]).toEqual([true, false]);
    h.update(places({ a: at(0), b: at(40) }));
    expect(h.allowed('b', 'a')).toBe(false);
  });

  it('starts just inside 20 m and stops at 20 m', () => {
    const { h, changes } = setup();
    h.update(places({ a: at(0), b: at(18.6) }));
    expect(h.allowed('b', 'a')).toBe(false);
    h.update(places({ a: at(0), b: at(18.3) }));
    expect(h.allowed('b', 'a')).toBe(true);
    h.update(places({ a: at(0), b: at(19.9) }));
    expect(h.allowed('b', 'a')).toBe(true);
    h.update(places({ a: at(0), b: at(20) }));
    expect(h.allowed('b', 'a')).toBe(false);
    h.update(places({ a: at(0), b: at(19) }));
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
