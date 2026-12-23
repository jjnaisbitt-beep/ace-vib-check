// Encryption for PM Route files (ported from the PM Route app; only change: it no longer throws at load when Web Crypto is missing).
// Encryption for PM Route data. Same code in the phone app (browser) and the office script (Node 18+).
// AES-256-GCM (authenticated encryption) with a key derived from a passcode by PBKDF2-SHA-256, 310,000 rounds.
// Nothing here is home-made cryptography: it only calls the platform's Web Crypto API.
//   RouteCrypto.deriveKey(pass, salt?, iter?) -> { key, salt, iter }
//   RouteCrypto.encryptJSON(obj, key) / decryptJSON(box, key)          (box = { iv, ct } base64)
//   RouteCrypto.encryptBytes(u8, key) / decryptBytes(box, key)
//   RouteCrypto.encryptFile(obj, password) / decryptFile(file, password) (whole route file, schema pm-route-encrypted/1)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RouteCrypto = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const C = (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) ? globalThis.crypto
    : (typeof require === 'function' ? require('crypto').webcrypto : null);
  // No Web Crypto (very old browser, or a page not served over https): load anyway so the page works; encryption calls fail with a clear message.
  const OK = !!(C && C.subtle);
  const need = () => { if (!OK) throw new Error('This browser cannot encrypt files here. Open the app over https in an up to date browser.'); };
  const ITER = 310000;
  const enc = new TextEncoder(), dec = new TextDecoder();

  function b64(u8) {
    if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
    let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s); }
  function unb64(s) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
    const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  const rand = n => { need(); return C.getRandomValues(new Uint8Array(n)); };

  async function deriveKey(pass, saltB64, iter) {
    need();
    const salt = saltB64 ? unb64(saltB64) : rand(16), rounds = iter || ITER;
    const base = await C.subtle.importKey('raw', enc.encode(String(pass)), 'PBKDF2', false, ['deriveKey']);
    const key = await C.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return { key, salt: b64(salt), iter: rounds }; }
  async function encryptBytes(u8, key) {
    const iv = rand(12); const ct = new Uint8Array(await C.subtle.encrypt({ name: 'AES-GCM', iv }, key, u8));
    return { iv: b64(iv), ct: b64(ct) }; }
  async function decryptBytes(box, key) {
    return new Uint8Array(await C.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct))); }
  const encryptJSON = (obj, key) => encryptBytes(enc.encode(JSON.stringify(obj)), key);
  const decryptJSON = async (box, key) => JSON.parse(dec.decode(await decryptBytes(box, key)));

  // A whole route file protected by its own password (for sending to the office).
  async function encryptFile(obj, password) {
    if (!password || String(password).length < 8) throw new Error('Use a password of at least 8 characters.');
    const { key, salt, iter } = await deriveKey(password);
    const box = await encryptJSON(obj, key);
    return { schema: 'pm-route-encrypted/1', note: 'Encrypted PM Route file. Open it in PM Route or the office report script with its password.',
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: iter, salt }, cipher: 'AES-256-GCM', iv: box.iv, ct: box.ct }; }
  async function decryptFile(file, password) {
    // Rounds and salt come from the file: only accept sane values, so a crafted file can't freeze the phone.
    const kdf = file && file.kdf, it = Number(kdf && kdf.iterations);
    if (!kdf || typeof kdf.salt !== 'string' || !Number.isInteger(it) || it < 100000 || it > 2000000 || typeof file.iv !== 'string' || typeof file.ct !== 'string')
      throw new Error('This route file uses settings this app does not accept.');
    const { key } = await deriveKey(password, kdf.salt, it);
    try { return await decryptJSON({ iv: file.iv, ct: file.ct }, key); }
    catch (e) { throw new Error('Wrong password, or the file was changed.'); } }
  const isEncryptedFile = o => !!o && o.schema === 'pm-route-encrypted/1';

  return { supported: OK, deriveKey, encryptBytes, decryptBytes, encryptJSON, decryptJSON, encryptFile, decryptFile, isEncryptedFile, b64, unb64, ITER };
});
