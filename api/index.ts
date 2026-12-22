// Vercel serverless entry: the same Express app that `npm start` runs locally.
// vercel.json rewrites /api/* here; static files (app, pose model, wasm) are served by Vercel's CDN.
import { createApp } from '../server/index';

export default createApp();
