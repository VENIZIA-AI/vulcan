import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ServerPins } from '../../transports/server-pins.ts';
import { createProject } from './project.helper.ts';

/** A self-signed certificate for `names` (by default `localhost` and `127.0.0.1`), its key and its pin. */
export const certificate = async (
  opts: { names?: string } = {},
): Promise<{
  dir: string;
  cert: string;
  key: string;
  pin: string;
}> => {
  const dir = createProject({ files: {} });
  const run = Bun.spawnSync([
    'openssl',
    'req',
    '-x509',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:prime256v1',
    '-nodes',
    '-keyout',
    join(dir, 'k.pem'),
    '-out',
    join(dir, 'c.pem'),
    '-days',
    '2',
    '-subj',
    '/CN=localhost',
    '-addext',
    `subjectAltName=${opts.names ?? 'DNS:localhost,IP:127.0.0.1'}`,
  ]);

  if (run.exitCode !== 0) {
    throw new Error('openssl is needed for the tls tests');
  }

  const cert = readFileSync(join(dir, 'c.pem'), 'utf8');

  return {
    dir,
    cert,
    key: readFileSync(join(dir, 'k.pem'), 'utf8'),
    pin: ServerPins.pinOf({ raw: new X509Certificate(cert).raw }),
  };
};
