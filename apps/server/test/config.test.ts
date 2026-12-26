import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readConfig } from '../src/config';
import { IpLimiter } from '../src/limits';
import { relayLogin } from '../src/relay';

const staging = { HYDVERSE_MODE: 'staging', PUBLIC_URL: 'https://ride.example.com/', PUBLIC_ADDRESS: '203.0.113.7', TURN_SECRET: 's'.repeat(40) };

describe('settings', () => {
  it('stay on this computer by default', () => {
    expect(readConfig({})).toMatchObject({ mode: 'development', host: '127.0.0.1', relay: null, publicOrigin: null });
    expect(readConfig({}, true).host).toBe('0.0.0.0');
  });
  it('accept a complete staging setup, reachable only through the proxy', () => {
    expect(readConfig(staging)).toMatchObject({ host: '127.0.0.1', publicOrigin: 'https://ride.example.com', maxRooms: 3 });
  });
  it.each([
    [{ PUBLIC_URL: 'http://ride.example.com' }, /https/], [{ PUBLIC_URL: '' }, /https/], [{ PUBLIC_ADDRESS: 'ride.example.com' }, /IPv4/],
    [{ TURN_SECRET: 'short' }, /32/], [{ PORT: 'x' }, /PORT/], [{ HYDVERSE_MODE: 'production' }, /development or staging/],
  ])('refuse to start with %o', (patch, message) => expect(() => readConfig({ ...staging, ...patch })).toThrow(message));
});

it('limits attempts by address and recovers', () => {
  let now = 0;
  const l = new IpLimiter(3, () => now);
  expect([1, 2, 3, 4].map(() => l.take('a'))).toEqual([true, true, true, false]);
  expect(l.take('b')).toBe(true);
  now = 20_000;
  expect([l.take('a'), l.take('a')]).toEqual([true, false]);
});

it('makes relay logins that expire and do not contain the secret', () => {
  const login = relayLogin(['turn:x'], 'secret', 1_000_000);
  expect(login.username).toMatch(/^44200:[0-9a-f]{12}$/);
  expect(login.credential).toBe(createHmac('sha1', 'secret').update(login.username).digest('base64'));
  expect(JSON.stringify(login)).not.toContain('secret');
});
