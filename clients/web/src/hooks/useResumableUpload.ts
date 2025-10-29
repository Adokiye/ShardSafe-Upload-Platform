// import { useCallback, useRef, useState } from 'react';

// function getMimeTypeFromName(fileName: string): string {
//   const ext = fileName.split('.').pop()?.toLowerCase() || '';
//   switch (ext) {
//     case 'mp4':
//       return 'video/mp4';
//     case 'mkv':
//       return 'video/x-matroska';
//     case 'mov':
//       return 'video/quicktime';
//     case 'jpg':
//     case 'jpeg':
//       return 'image/jpeg';
//     case 'png':
//       return 'image/png';
//     case 'gif':
//       return 'image/gif';
//     case 'mp3':
//       return 'audio/mpeg';
//     case 'wav':
//       return 'audio/wav';
//     case 'pdf':
//       return 'application/pdf';
//     case 'zip':
//       return 'application/zip';
//     default:
//       return 'application/octet-stream';
//   }
// }


// const UPLOADS_API_BASE_URL = process.env.REACT_APP_UPLOADS_API ?? 'http://localhost:3000';
// const STORAGE_KEY_PREFIX = 'resumable-upload:';

// export type UploadStatus =
//   | 'idle'
//   | 'initiating'
//   | 'uploading'
//   | 'completing'
//   | 'processing'
//   | 'ready'
//   | 'error';

// export interface ReadyPayload {
//   processedLocation: string;
//   encryption?: {
//     encryptedDataKey: string;
//     kmsKeyId: string;
//     iv: string;
//     authTag: string;
//   };
// }

// interface PersistedState {
//   sessionId: string;
//   uploadId: string;
//   partSize: number;
//   key: string;
//   bucket: string;
//   parts: Record<number, { etag: string; size: number }>;
// }

// interface UploadController {
//   start: (file: File) => Promise<void>;
//   reset: () => void;
//   status: UploadStatus;
//   progress: number;
//   uploadedBytes: number;
//   error?: Error;
//   readyPayload?: ReadyPayload;
// }

// interface InitiateResponse {
//   sessionId: string;
//   uploadId: string;
//   bucket: string;
//   key: string;
//   partSize: number;
// }

// interface PresignedPartResponse {
//   url: string;
//   headers?: Record<string, string>;
// }

// // Allow arbitrary server strings but we’ll normalize to lowercase before use.
// interface SessionStatus {
//   status: string; // server may send 'READY', 'ready', etc.
//   processedLocation?: string;
//   encryption?: ReadyPayload['encryption'];
//   parts: { partNumber: number; etag: string; size: number }[];
// }

// const concurrencyDefault = 4;

// export function useResumableUpload(concurrency = concurrencyDefault): UploadController {
//   const [status, setStatus] = useState<UploadStatus>('idle');
//   const [progress, setProgress] = useState(0);
//   const [uploadedBytes, setUploadedBytes] = useState(0);
//   const [error, setError] = useState<Error>();
//   const [readyPayload, setReadyPayload] = useState<ReadyPayload>();

//   const abortRef = useRef<boolean>(false);
//   const fileRef = useRef<File | null>(null);

//   // ✅ initialize refs with a value and allow null
//   const persistedRef = useRef<PersistedState | null>(null);
//   const storageKeyRef = useRef<string | null>(null);

//   const reset = useCallback(() => {
//     abortRef.current = true;
//     setStatus('idle');
//     setProgress(0);
//     setUploadedBytes(0);
//     setReadyPayload(undefined);
//     setError(undefined);
//     if (storageKeyRef.current) {
//       localStorage.removeItem(storageKeyRef.current);
//     }
//     fileRef.current = null;
//     persistedRef.current = null;
//     storageKeyRef.current = null;
//   }, []);

//   const persistState = useCallback(
//     (state: PersistedState | undefined | null) => {
//       const storageKey = storageKeyRef.current;
//       if (!storageKey) return;
//       if (!state) {
//         localStorage.removeItem(storageKey);
//         return;
//       }
//       localStorage.setItem(storageKey, JSON.stringify(state));
//     },
//     [],
//   );

//   const initiate = useCallback(async (file: File): Promise<PersistedState> => {
//     const mimeType = file.type || getMimeTypeFromName(file.name);
//     const response = await fetch(`${UPLOADS_API_BASE_URL}/uploads/sessions`, {
//       method: 'POST',
//       headers: { 'Content-Type': 'application/json' },
//       body: JSON.stringify({
//         fileName: file.name,
//         fileSize: file.size,
//         mimeType,
//       }),
//     });
//     if (!response.ok) {
//       console.log(response)
//       throw new Error('Failed to initiate upload');
//     }
//     const payload = (await response.json()) as InitiateResponse;
//     const state: PersistedState = {
//       sessionId: payload.sessionId,
//       uploadId: payload.uploadId,
//       bucket: payload.bucket,
//       key: payload.key,
//       partSize: payload.partSize,
//       parts: {},
//     };
//     persistState(state);
//     return state;
//   }, [persistState]);

//   const completeUpload = useCallback(async (state: PersistedState) => {
//     setStatus('processing');
//     const parts = Object.entries(state.parts).map(([partNumber, part]) => ({
//       partNumber: Number(partNumber),
//       etag: part.etag,
//       size: part.size,
//     }));

//     const response = await fetch(
//       `${UPLOADS_API_BASE_URL}/uploads/sessions/${state.sessionId}/complete`,
//       {
//         method: 'POST',
//         headers: { 'Content-Type': 'application/json' },
//         body: JSON.stringify({ parts }),
//       },
//     );
//     if (!response.ok) {
//       throw new Error('Failed to complete upload');
//     }

//     const poll = async (): Promise<ReadyPayload> => {
//       const statusResponse = await fetch(
//         `${UPLOADS_API_BASE_URL}/uploads/sessions/${state.sessionId}`,
//       );
//       if (!statusResponse.ok) {
//         throw new Error('Failed to poll session status');
//       }
//       const sessionStatus = (await statusResponse.json()) as SessionStatus;

//       // ✅ normalize case from server
//       const normalized = sessionStatus.status.toLowerCase();

//       if (normalized === 'ready') {
//         return {
//           processedLocation: sessionStatus.processedLocation!,
//           encryption: sessionStatus.encryption,
//         };
//       }
//       if (normalized === 'error') {
//         throw new Error('Upload processing failed');
//       }

//       await new Promise((resolve) => setTimeout(resolve, 1500));
//       return poll();
//     };

//     const ready = await poll();
//     setStatus('ready');
//     setReadyPayload(ready);
//     if (fileRef.current) {
//       setUploadedBytes(fileRef.current.size);
//       setProgress(1);
//     }
//     persistState(null);
//   }, [persistState]);

//   const start = useCallback(
//     async (file: File) => {
//       abortRef.current = false;
//       fileRef.current = file;
//       const storageKey = STORAGE_KEY_PREFIX + fingerprint(file);
//       storageKeyRef.current = storageKey;
//       setStatus('initiating');
//       setError(undefined);
//       setReadyPayload(undefined);
//       setProgress(0);
//       setUploadedBytes(0);

//       const persisted = loadPersistedState(storageKey);
//       if (persisted) {
//         persistedRef.current = persisted;
//       }

//       const session = persisted ?? (await initiate(file));
//       persistedRef.current = session;
//       persistState(session);

//       const queuedParts = buildPartPlan(file, session.partSize, session.parts);
//       if (queuedParts.length === 0) {
//         await completeUpload(session);
//         return;
//       }

//       setStatus('uploading');
//       await uploadParts(
//         file,
//         session,
//         queuedParts,
//         concurrency,
//         (delta) => {
//           setUploadedBytes((prev) => {
//             const next = prev + delta;
//             if (fileRef.current) {
//               setProgress(next / fileRef.current.size);
//             }
//             return next;
//           });
//         },
//         (parts) => {
//           const nextParts = { ...session.parts };
//           for (const part of parts) {
//             nextParts[part.partNumber] = { etag: part.etag, size: part.size };
//           }
//           persistedRef.current = {
//             ...session,
//             parts: nextParts,
//           };
//           persistState(persistedRef.current);
//         },
//       );

//       if (abortRef.current) return;

//       setStatus('completing');
//       if (persistedRef.current) {
//         await completeUpload(persistedRef.current);
//       } else {
//         // Fallback: complete with the latest session object
//         await completeUpload(session);
//       }
//     },
//     [concurrency, initiate, persistState, completeUpload],
//   );

//   const guardedStart = useCallback(
//     async (file: File) => {
//       try {
//         await start(file);
//       } catch (err) {
//         console.error(err);
//         setStatus('error');
//         setError(err as Error);
//       }
//     },
//     [start],
//   );

//   return {
//     start: guardedStart,
//     reset,
//     status,
//     progress,
//     uploadedBytes,
//     error,
//     readyPayload,
//   };
// }

// function loadPersistedState(key: string): PersistedState | undefined {
//   const raw = localStorage.getItem(key);
//   if (!raw) return undefined;
//   try {
//     const parsed = JSON.parse(raw) as PersistedState;
//     return parsed;
//   } catch (error) {
//     console.warn('Failed to parse persisted upload state', error);
//     localStorage.removeItem(key);
//     return undefined;
//   }
// }

// function fingerprint(file: File): string {
//   return `${file.name}:${file.size}:${file.lastModified}`;
// }

// function buildPartPlan(
//   file: File,
//   partSize: number,
//   existingParts: Record<number, { etag: string; size: number }> = {},
// ) {
//   const totalParts = Math.ceil(file.size / partSize);
//   const plan: number[] = [];
//   for (let partNumber = 1; partNumber <= totalParts; partNumber += 1) {
//     if (!existingParts[partNumber]) {
//       plan.push(partNumber);
//     }
//   }
//   return plan;
// }

// async function uploadParts(
//   file: File,
//   state: PersistedState,
//   parts: number[],
//   concurrency: number,
//   onProgress: (delta: number) => void,
//   onPartsComplete: (parts: { partNumber: number; etag: string; size: number }[]) => void,
// ) {
//   const queue = [...parts];
//   const active: Promise<void>[] = [];

//   const runNext = async (): Promise<void> => {
//     const nextPart = queue.shift();
//     if (!nextPart) return;
//     const partInfo = await uploadSinglePart(file, state, nextPart, onProgress);
//     onPartsComplete([partInfo]);
//     await runNext();
//   };

//   for (let i = 0; i < concurrency; i += 1) {
//     active.push(runNext());
//   }

//   await Promise.all(active);
// }

// async function uploadSinglePart(
//   file: File,
//   state: PersistedState,
//   partNumber: number,
//   onProgress: (delta: number) => void,
// ): Promise<{ partNumber: number; etag: string; size: number }> {
//   const start = (partNumber - 1) * state.partSize;
//   const end = Math.min(start + state.partSize, file.size);
//   const chunk = file.slice(start, end);

//   const response = await fetch(
//     `${UPLOADS_API_BASE_URL}/uploads/sessions/${state.sessionId}/parts`,
//     {
//       method: 'POST',
//       headers: { 'Content-Type': 'application/json' },
//       body: JSON.stringify({ partNumber }),
//     },
//   );
//   if (!response.ok) {
//     throw new Error(`Failed to request part URL (${partNumber})`);
//   }

//   const presigned = (await response.json()) as PresignedPartResponse;

//   const uploadResponse = await fetch(presigned.url, {
//     method: 'PUT',
//     body: chunk,
//     headers: presigned.headers, // ok if undefined
//   });
//   if (!uploadResponse.ok) {
//     throw new Error(`Failed to upload part ${partNumber}`);
//   }

//   const etag = uploadResponse.headers.get('ETag')?.replace(/"/g, '') ?? `${partNumber}`;
//   onProgress(chunk.size);
//   return { partNumber, etag, size: chunk.size };
// }
