// import React, { useCallback, useEffect, useState } from 'react';
// import {
//   ReadyPayload,
//   UploadStatus,
//   useResumableUpload,
// } from '../hooks/useResumableUpload';
// import { DEFAULT_MASTER_KEY } from '../helpers/encryption';
// import { EncryptedAssetViewer } from './EncryptedAssetViewer';

// interface Props {
//   concurrency?: number;
//   onReady?: (payload: ReadyPayload) => void;
// }

// const statusLabels: Record<UploadStatus, string> = {
//   idle: 'Select a file to begin',
//   initiating: 'Preparing upload…',
//   uploading: 'Uploading chunks…',
//   completing: 'Finalising upload…',
//   processing: 'Processing media…',
//   ready: 'Upload complete',
//   error: 'Upload failed',
// };

// export const ResumableUploader: React.FC<Props> = ({ concurrency, onReady }) => {
//   const upload = useResumableUpload(concurrency);
//   const [fileName, setFileName] = useState<string>();
//   const [masterKey, setMasterKey] = useState<string>(DEFAULT_MASTER_KEY);

//   const statusLabel = statusLabels[upload.status];

//   const readyPayload = upload.readyPayload;

//   useEffect(() => {
//     if (readyPayload && onReady) {
//       onReady(readyPayload);
//     }
//   }, [onReady, readyPayload]);

//   const handleFile = useCallback(
//     async (file: File) => {
//       setFileName(file.name);
//       await upload.start(file);
//     },
//     [upload],
//   );

//   const onFileChange = useCallback(
//     async (event: React.ChangeEvent<HTMLInputElement>) => {
//       const file = event.target.files?.[0];
//       if (!file) return;
//       await handleFile(file);
//     },
//     [handleFile],
//   );

//   const resetUpload = useCallback(() => {
//     upload.reset();
//     setFileName(undefined);
//   }, [upload]);

//   return (
//     <div
//       style={{
//         border: '1px dashed #aaa',
//         padding: '1.5rem',
//         borderRadius: 8,
//         maxWidth: 640,
//         margin: '0 auto',
//       }}
//     >
//       <h2 style={{ marginTop: 0 }}>Secure resumable upload</h2>
//       <p style={{ color: '#555', marginTop: 0 }}>
//         Upload large media files using multipart uploads. When processing completes,
//         decrypt assets locally in your browser using the same master key as the
//         backend.
//       </p>

//       <label
//         style={{
//           display: 'block',
//           marginBottom: '0.5rem',
//           fontWeight: 600,
//         }}
//       >
//         Encryption master key
//       </label>
//       <input
//         type="text"
//         value={masterKey}
//         onChange={(event) => setMasterKey(event.target.value)}
//         style={{
//           width: '100%',
//           padding: '0.5rem',
//           borderRadius: 4,
//           border: '1px solid #ccc',
//           marginBottom: '1rem',
//           fontFamily: 'monospace',
//         }}
//       />

//       <input type="file" onChange={onFileChange} />

//       <div style={{ marginTop: '0.75rem' }}>
//         <strong>Status:</strong> {statusLabel}
//       </div>

//       {fileName && (
//         <p style={{ marginTop: '0.5rem' }}>
//           File: <code>{fileName}</code>
//         </p>
//       )}

//       <progress
//         value={upload.progress}
//         max={1}
//         style={{ width: '100%', height: '1rem', marginTop: '0.5rem' }}
//       />

//       {upload.error && (
//         <p style={{ color: 'red' }}>{upload.error.message}</p>
//       )}

//       {upload.status !== 'idle' && (
//         <button
//           type="button"
//           onClick={resetUpload}
//           style={{
//             marginTop: '0.75rem',
//             background: '#f3f3f3',
//             border: '1px solid #ccc',
//             borderRadius: 4,
//             padding: '0.35rem 0.75rem',
//           }}
//         >
//           Reset
//         </button>
//       )}

//       {readyPayload && (
//         <div style={{ marginTop: '1.5rem' }}>
//           <EncryptedAssetViewer
//             sessionId={readyPayload.sessionId}
//             assetType="processed"
//             asset={readyPayload.processed}
//             label="Processed asset"
//             masterKey={masterKey}
//           />

//           {readyPayload.overlay && (
//             <EncryptedAssetViewer
//               sessionId={readyPayload.sessionId}
//               assetType="overlay"
//               asset={readyPayload.overlay}
//               label="Overlay image"
//               masterKey={masterKey}
//             />
//           )}
//         </div>
//       )}
//     </div>
//   );
// };