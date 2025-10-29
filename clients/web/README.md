# React Resumable Upload Demo

This folder contains a lightweight React implementation that speaks to the NestJS upload API.  The components are framework-agnostic so they can be copied into any Vite, CRA, or Next.js project.

## Files

| File | Purpose |
| --- | --- |
| `src/useResumableUpload.ts` | Custom hook that orchestrates multipart uploads, retries, and completion polling. |
| `src/ResumableUploader.tsx` | Drop-in component with drag-and-drop support and progress UI. |

## Usage

1. Copy the `src` files into your React application.
2. Set the `UPLOADS_API_BASE_URL` constant to your NestJS instance (e.g. `http://localhost:3000`).
3. Render `<ResumableUploader />` anywhere in your component tree.

The hook maintains progress in `localStorage` so uploads resume automatically after a refresh.  It also emits a callback when the backend marks the asset `READY`, making it trivial to hand the HLS manifest URL to Bitmovie Player.
