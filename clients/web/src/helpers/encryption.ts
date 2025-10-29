// import { EncryptionArtifacts } from '../hooks/useResumableUpload';

// export const DEFAULT_MASTER_KEY =
//   process.env.REACT_APP_LOCAL_MASTER_KEY ??
//   'local-master-key-placeholder-32bytes-long!!';

// export function base64ToUint8Array(base64: string): Uint8Array {
//   const normalized = base64.replace(/\s/g, '');
//   const binary = atob(normalized);
//   const bytes = new Uint8Array(binary.length);
//   for (let i = 0; i < binary.length; i += 1) {
//     bytes[i] = binary.charCodeAt(i);
//   }
//   return bytes;
// }

// export async function unwrapDataKey(
//   encryptedDataKey: string,
//   masterKey = DEFAULT_MASTER_KEY,
// ): Promise<ArrayBuffer> {
//   const trimmed = masterKey.slice(0, 32);
//   if (trimmed.length < 32) {
//     throw new Error('Master key must be at least 32 characters long');
//   }
//   const keyBytes = new TextEncoder().encode(trimmed);
//   const wrappingKey = await crypto.subtle.importKey(
//     'raw',
//     keyBytes,
//     'AES-GCM',
//     false,
//     ['decrypt'],
//   );
//   const payload = base64ToUint8Array(encryptedDataKey);
//   const iv = new Uint8Array(12);
//   const decrypted = await crypto.subtle.decrypt(
//     { name: 'AES-GCM', iv },
//     wrappingKey,
//     payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength),
//   );
//   return decrypted;
// }

// export async function decryptCiphertext(params: {
//   ciphertext: ArrayBuffer | Uint8Array;
//   encryption: EncryptionArtifacts;
//   masterKey?: string;
// }): Promise<Uint8Array> {
//   const rawCiphertext =
//     params.ciphertext instanceof Uint8Array
//       ? params.ciphertext
//       : new Uint8Array(params.ciphertext);
//   const authTag = base64ToUint8Array(params.encryption.authTag);
//   const sealed = new Uint8Array(rawCiphertext.length + authTag.length);
//   sealed.set(rawCiphertext);
//   sealed.set(authTag, rawCiphertext.length);

//   const dataKeyBytes = await unwrapDataKey(
//     params.encryption.encryptedDataKey,
//     params.masterKey,
//   );
//   const dataKey = await crypto.subtle.importKey(
//     'raw',
//     dataKeyBytes,
//     'AES-GCM',
//     false,
//     ['decrypt'],
//   );
//   const iv = base64ToUint8Array(params.encryption.iv);
//   const plaintext = await crypto.subtle.decrypt(
//     { name: 'AES-GCM', iv },
//     dataKey,
//     sealed.buffer.slice(sealed.byteOffset, sealed.byteOffset + sealed.byteLength),
//   );
//   return new Uint8Array(plaintext);
// }