import nacl from './vendor/nacl.js';
import { blake2b } from './vendor/blake2b.js';

if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
  nacl.setPRNG((x, n) => {
    const v = new Uint8Array(n);
    globalThis.crypto.getRandomValues(v);
    for (let i = 0; i < n; i++) x[i] = v[i];
  });
}

const SEAL_OVERHEAD = nacl.box.publicKeyLength + nacl.box.overheadLength; // 32 + 16 = 48

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

/**
 * Derive the 24-byte libsodium sealed-box nonce:
 * blake2b(ephemeralPublicKey || recipientPublicKey, outlen=24)
 */
function sealNonce(epk, rpk) {
  const combined = new Uint8Array(epk.length + rpk.length);
  combined.set(epk, 0);
  combined.set(rpk, epk.length);
  return blake2b(combined, null, nacl.box.nonceLength);
}

/**
 * Encrypts a UTF-8 secret value using libsodium's crypto_box_seal format
 * required by the GitHub Actions Secrets REST API.
 *
 * @param {string} secretValue - Plaintext secret string
 * @param {string} publicKeyBase64 - Base64-encoded 32-byte X25519 repo public key
 * @returns {string} Base64-encoded sealed box
 */
export function sealSecret(secretValue, publicKeyBase64) {
  const message = new TextEncoder().encode(secretValue);
  const recipientPublicKey = base64ToBytes(publicKeyBase64);

  if (recipientPublicKey.length !== nacl.box.publicKeyLength) {
    throw new Error(`Invalid GitHub public key length: ${recipientPublicKey.length}`);
  }

  const ephemeral = nacl.box.keyPair();
  const nonce = sealNonce(ephemeral.publicKey, recipientPublicKey);
  const encrypted = nacl.box(message, nonce, recipientPublicKey, ephemeral.secretKey);

  const output = new Uint8Array(message.length + SEAL_OVERHEAD);
  output.set(ephemeral.publicKey, 0);
  output.set(encrypted, ephemeral.publicKey.length);

  return bytesToBase64(output);
}

/**
 * Encode a UTF-8 string to base64 (for GitHub Contents API).
 */
export function utf8ToBase64(text) {
  return bytesToBase64(new TextEncoder().encode(text));
}
