// The secret code that unlocks the Super Laser Tank and Super Laser Tower.
// Only a SHA-256 fingerprint of the code is stored here, so reading the
// source does not reveal it. The relay server checks the code for online
// games; the browser checks it for games against bots.

export const SECRET_CODE_SHA256 = 'a627150fae08e76ced1ff0dbbbf37e48a8d77f9d47dc5f70f780b2f906e0fcc7';

/** Codes are not case sensitive and ignore spaces around them. */
export function normalizeSecretCode(code: string): string {
  return String(code ?? '').trim().toLowerCase();
}
