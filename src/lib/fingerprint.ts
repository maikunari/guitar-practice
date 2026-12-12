/**
 * A short, stable id for a file's contents, so settings follow the file even
 * if it is renamed. Not cryptographic: it only has to tell a person's own
 * practice files apart. (Web Crypto is unavailable over plain http on the
 * tailnet, which is why this is hand-rolled.)
 */
export function fingerprint(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] ?? 0;
    h1 = Math.imul(h1 ^ byte, 0x01000193);
    h2 = Math.imul(h2 + byte, 0x85ebca6b) ^ (h2 >>> 13);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return `${hex(h1)}${hex(h2)}-${bytes.length.toString(36)}`;
}
