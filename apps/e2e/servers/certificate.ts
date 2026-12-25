import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

/**
 * A certificate for https://localhost, new for every run and never written to disk. Node.js can read
 * certificates but not make them, so this writes one: DER, the binary form, is only nested
 * type-length-content values. The browsers are told to accept it (playwright.config.ts).
 */

/** One value in DER, the binary form of certificates: its type, its length, its content. */
function der(type: number, ...content: Buffer[]): Buffer {
  const body = Buffer.concat(content);
  const { length } = body;
  const size =
    length < 0x80 ? [length] : length < 0x100 ? [0x81, length] : [0x82, length >> 8, length & 0xff];
  return Buffer.concat([Buffer.from([type, ...size]), body]);
}
const sequence = (...content: Buffer[]) => der(0x30, ...content);
const id = (hex: string) => der(0x06, Buffer.from(hex, 'hex'));
const time = (ms: number) =>
  der(0x17, Buffer.from(`${new Date(ms).toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));

export function localhostCertificate(): { key: string; cert: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const DAY = 86_400_000;
  const ecdsaWithSha256 = sequence(id('2a8648ce3d040302'));
  const name = sequence(der(0x31, sequence(id('550403'), der(0x0c, Buffer.from('localhost')))));
  const hosts = sequence(
    der(0x82, Buffer.from('localhost')),
    der(0x87, Buffer.from([127, 0, 0, 1])),
  );
  const content = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))), // version 3
    der(0x02, Buffer.from([1]), randomBytes(8)), // serial number
    ecdsaWithSha256,
    name, // who signed it
    sequence(time(Date.now() - DAY), time(Date.now() + 2 * DAY)),
    name, // whose it is
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, sequence(sequence(id('551d11'), der(0x04, hosts)))), // the host names it is valid for
  );
  const signature = der(0x03, Buffer.from([0]), sign('sha256', content, privateKey));
  const base64 = sequence(content, ecdsaWithSha256, signature).toString('base64');
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    cert: `-----BEGIN CERTIFICATE-----\n${base64.replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`,
  };
}
