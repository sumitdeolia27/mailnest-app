import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

/**
 * The Google sign-in file built into this copy, so people sign in with Google without setting anything up.
 * It is the JSON file Google Cloud gives for a Desktop app client, saved as google-client.local.json next to
 * this config. It stays out of the code and out of git. Without it, MailNest asks for the file on first sign-in.
 */
const clientFile = resolve(import.meta.dirname, 'google-client.local.json');
const builtInClient = existsSync(clientFile) ? readFileSync(clientFile, 'utf8') : null;

// A sandboxed preload can only load CommonJS, so both Node-side bundles use it.
const commonjs = { rollupOptions: { output: { format: 'cjs' as const, entryFileNames: '[name].js' } } };

export default defineConfig({
  main: { define: { __GOOGLE_CLIENT_FILE__: JSON.stringify(builtInClient) }, build: { externalizeDeps: false, ...commonjs } },
  preload: { build: { externalizeDeps: false, ...commonjs } },
  renderer: {
    root: resolve(import.meta.dirname, 'src/renderer'),
    plugins: [react()],
    build: { rollupOptions: { input: resolve(import.meta.dirname, 'src/renderer/index.html') } },
  },
});
