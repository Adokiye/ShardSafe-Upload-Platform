// import React, { useCallback, useEffect, useRef, useState } from 'react';
// import {
//   EncryptedAssetSummary,
//   EncryptionArtifacts,
// } from '../hooks/useResumableUpload';
// import { base64ToUint8Array, decryptCiphertext } from './encryption';

// const UPLOADS_API_BASE_URL =
//   process.env.REACT_APP_UPLOADS_API ?? 'http://localhost:3000';

// interface Props {
//   sessionId: string;
//   assetType: 'processed' | 'overlay';
//   asset: EncryptedAssetSummary;
//   label: string;
//   masterKey: string;
// }

// interface AssetResponse {
//   ciphertext: string;
//   contentType: string;
//   encryption: EncryptionArtifacts;
// }

// type ViewerState =
//   | { status: 'idle' }
//   | { status: 'loading' }
//   | { status: 'error'; error: Error }
//   | {
//       status: 'ready';
//       url: string;
//       contentType: string;
//       textPreview?: string;
//     };

// export const EncryptedAssetViewer: React.FC<Props> = ({
//   sessionId,
//   assetType,
//   asset,
//   label,
//   masterKey,
// }) => {
//   const [state, setState] = useState<ViewerState>({ status: 'idle' });
//   const objectUrlRef = useRef<string>();

//   useEffect(() => {
//     setState({ status: 'idle' });
//     if (objectUrlRef.current) {
//       URL.revokeObjectURL(objectUrlRef.current);
//       objectUrlRef.current = undefined;
//     }
//   }, [asset.location, asset.encryption.encryptedDataKey, masterKey]);

//   useEffect(() => {
//     return () => {
//       if (objectUrlRef.current) {
//         URL.revokeObjectURL(objectUrlRef.current);
//         objectUrlRef.current = undefined;
//       }
//     };
//   }, []);

//   const decryptAsset = useCallback(async () => {
//     setState({ status: 'loading' });
//     try {
//       const response = await fetch(
//         `${UPLOADS_API_BASE_URL}/uploads/sessions/${sessionId}/assets/${assetType}`,
//       );
//       if (!response.ok) {
//         throw new Error('Failed to download encrypted asset');
//       }
//       const payload = (await response.json()) as AssetResponse;
//       const ciphertext = base64ToUint8Array(payload.ciphertext);
//       const encryption = payload.encryption ?? asset.encryption;
//       const plaintext = await decryptCiphertext({
//         ciphertext,
//         encryption,
//         masterKey,
//       });
//       const blob = new Blob([plaintext], { type: payload.contentType });
//       if (objectUrlRef.current) {
//         URL.revokeObjectURL(objectUrlRef.current);
//       }
//       const objectUrl = URL.createObjectURL(blob);
//       objectUrlRef.current = objectUrl;

//       let textPreview: string | undefined;
//       if (
//         payload.contentType.startsWith('text/') ||
//         payload.contentType.includes('json') ||
//         payload.contentType.includes('mpegurl') ||
//         payload.contentType.includes('mpegURL')
//       ) {
//         textPreview = new TextDecoder().decode(plaintext);
//       }

//       setState({
//         status: 'ready',
//         url: objectUrl,
//         contentType: payload.contentType,
//         textPreview,
//       });
//     } catch (error) {
//       setState({ status: 'error', error: error as Error });
//     }
//   }, [asset.encryption, assetType, masterKey, sessionId]);

//   return (
//     <section
//       style={{
//         border: '1px solid #ddd',
//         borderRadius: 8,
//         padding: '1rem',
//         marginTop: '1rem',
//       }}
//     >
//       <h3 style={{ marginTop: 0 }}>{label}</h3>
//       <dl
//         style={{
//           display: 'grid',
//           gridTemplateColumns: 'max-content 1fr',
//           columnGap: '1rem',
//           rowGap: '0.25rem',
//           fontSize: '0.9rem',
//         }}
//       >
//         <dt>Location</dt>
//         <dd style={{ margin: 0, wordBreak: 'break-all' }}>{asset.location}</dd>
//         <dt>Content type</dt>
//         <dd style={{ margin: 0 }}>{asset.contentType}</dd>
//         <dt>Encrypted key</dt>
//         <dd style={{ margin: 0, wordBreak: 'break-all' }}>
//           {asset.encryption.encryptedDataKey}
//         </dd>
//         <dt>IV</dt>
//         <dd style={{ margin: 0 }}>{asset.encryption.iv}</dd>
//         <dt>Auth tag</dt>
//         <dd style={{ margin: 0 }}>{asset.encryption.authTag}</dd>
//       </dl>

//       <button
//         type="button"
//         onClick={decryptAsset}
//         disabled={state.status === 'loading'}
//         style={{
//           marginTop: '0.75rem',
//           padding: '0.5rem 1rem',
//           borderRadius: 4,
//           border: '1px solid #444',
//           background: '#222',
//           color: '#fff',
//           cursor: state.status === 'loading' ? 'not-allowed' : 'pointer',
//         }}
//       >
//         {state.status === 'loading' ? 'Decrypting…' : 'Decrypt & preview'}
//       </button>

//       {state.status === 'error' && (
//         <p style={{ color: '#c00', marginTop: '0.75rem' }}>
//           {state.error.message}
//         </p>
//       )}

//       {state.status === 'ready' && (
//         <div style={{ marginTop: '1rem' }}>
//           <p style={{ marginTop: 0 }}>
//             Content type: <code>{state.contentType}</code>
//           </p>
//           <a
//             href={state.url}
//             download={label.replace(/\s+/g, '-').toLowerCase()}
//             style={{
//               display: 'inline-block',
//               marginBottom: '0.75rem',
//               color: '#1a73e8',
//             }}
//           >
//             Download decrypted file
//           </a>

//           {asset.contentType.startsWith('image/') ? (
//             <img
//               src={state.url}
//               alt={label}
//               style={{
//                 maxWidth: '100%',
//                 height: 'auto',
//                 borderRadius: 4,
//                 border: '1px solid #ccc',
//               }}
//             />
//           ) : state.textPreview ? (
//             <pre
//               style={{
//                 background: '#111',
//                 color: '#0f0',
//                 padding: '1rem',
//                 borderRadius: 4,
//                 maxHeight: 320,
//                 overflow: 'auto',
//                 whiteSpace: 'pre-wrap',
//                 wordBreak: 'break-word',
//               }}
//             >
//               {state.textPreview}
//             </pre>
//           ) : (
//             <p>Preview not available for this content type.</p>
//           )}
//         </div>
//       )}
//     </section>
//   );
// };