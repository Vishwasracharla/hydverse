import { IDLE, type PlayerInput } from '@hydverse/sim';
import { describe, expect, it } from 'vitest';
import { InputQueue, cleanName, makeCode, packInput, parseCode, parseInput, unpackInput, type InputFrame } from '../src';

const frame = (seq: number, patch: Partial<PlayerInput> = {}): InputFrame => packInput(seq, { ...IDLE, ...patch });

describe('input messages', () => {
  it('round trips every button', () => {
    const input = { forward: 1, turn: -1, space: true, sprint: false, yaw: 1.25, interact: true, ride: false, recover: true };
    expect(unpackInput(packInput(7, input))).toEqual(input);
  });
  it.each([
    ['not a list', { x: 100, y: 0, z: 0 }], ['empty', []], ['too many', Array.from({ length: 13 }, (_, i) => frame(i + 1))],
    ['extra fields', [[1, 0, 0, 0, 0, 500]]], ['too strong', [[1, 50, 0, 0, 0]]], ['not a number', [[1, NaN, 0, 0, 0]]],
    ['text', [['1', 0, 0, 0, 0]]], ['unknown button', [[1, 0, 0, 32, 0]]], ['fractional seq', [[1.5, 0, 0, 0, 0]]], ['wild yaw', [[1, 0, 0, 0, 1e9]]],
  ])('rejects %s', (_, message) => expect(parseInput(message)).toBeNull());
});

describe('input queue', () => {
  it('uses one input per step however fast they arrive', () => {
    const q = new InputQueue();
    q.push(Array.from({ length: 6 }, (_, i) => frame(i + 1, { forward: 1 })));
    q.next();
    q.next();
    expect(q.ack).toBe(2);
  });
  it('ignores stale and repeated input', () => {
    const q = new InputQueue();
    q.push([frame(5), frame(6)]);
    q.push([frame(3, { forward: 1 }), frame(6, { forward: 1 })]);
    expect(q.next().forward).toBe(0);
    expect(q.next().forward).toBe(0);
    expect(q.ack).toBe(6);
  });
  it('coasts through a short gap, then lets go of the keys', () => {
    const q = new InputQueue();
    q.push([frame(1, { forward: 1, interact: true }), frame(2, { forward: 1, interact: true })]);
    q.next();
    q.next();
    expect(q.next()).toMatchObject({ forward: 1, interact: false });
    for (let i = 0; i < 20; i++) q.next();
    expect(q.next().forward).toBe(0);
  });
  it('catches up after a burst without losing a key press', () => {
    const q = new InputQueue();
    q.push(Array.from({ length: 12 }, (_, i) => frame(i + 1, { interact: i === 3 })));
    expect(q.next().interact).toBe(true);
    expect(q.ack).toBe(11);
  });
  it('drops a flood', () => {
    const q = new InputQueue();
    for (let i = 0; i < 100; i++) q.push(Array.from({ length: 12 }, (_, k) => frame(i * 12 + k + 1)));
    expect(q.dropped).toBeGreaterThan(1000);
  });
});

describe('names and codes', () => {
  it('cleans names', () => {
    expect(cleanName('  Asha \n\u202e  Rao ')).toBe('Asha Rao');
    expect(cleanName('')).toBe('Guest');
    expect(cleanName({ a: 1 })).toBe('Guest');
    expect([...cleanName('అ'.repeat(50))].length).toBe(20);
  });
  it('makes and reads codes', () => {
    const code = makeCode(new Uint8Array([0, 40, 80, 120, 160, 200, 240, 255]));
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(parseCode(` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `)).toBe(code);
    expect(parseCode(`http://localhost:2567/?join=${code}#x`)).toBe(code);
    expect(parseCode('short')).toBeNull();
    expect(parseCode('ABCDEFG0')).toBeNull();
  });
});
