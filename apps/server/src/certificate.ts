import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../.certs/', import.meta.url));

/**
 * A certificate for this computer's own network addresses. Browsers only allow microphones on secure pages.
 * They warn once, because nobody else vouches for it. Returns null when openssl is not installed.
 */
export function localCertificate(addresses: readonly string[]): { key: string; cert: string } | null {
  const names = ['DNS:localhost', 'IP:127.0.0.1', ...addresses.map((a) => `IP:${a}`)].join(',');
  const [key, cert, made] = ['key.pem', 'cert.pem', 'made.json'].map((f) => DIR + f) as [string, string, string];
  const read = () => ({ key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') });
  if (existsSync(made)) {
    const old = JSON.parse(readFileSync(made, 'utf8')) as { names: string; until: number };
    if (old.names === names && old.until > Date.now()) return read();
  }
  try {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '90', '-subj', '/CN=HYDverse local',
      '-addext', `subjectAltName=${names}`, '-keyout', key, '-out', cert,
    ], { stdio: 'ignore' });
    writeFileSync(made, JSON.stringify({ names, until: Date.now() + 80 * 86_400_000 }));
    return read();
  } catch {
    return null;
  }
}
