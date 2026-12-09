// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import securityCheck from './scripts/security-check.mjs';
import { execSync } from 'node:child_process';

// The build shown in the footer, so the live site says which commit it was built from.
// GitHub Actions sets GITHUB_RUN_NUMBER (counts up with every deploy run) and GITHUB_SHA;
// a local build has no build number ("dev") and asks git for the commit.
const gitSha = () => {
  try {
    return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
};
const BUILD_NUMBER = process.env.GITHUB_RUN_NUMBER || 'dev';
const BUILD_SHA = (process.env.GITHUB_SHA || gitSha()).slice(0, 7) || 'dev';
const BUILD_TIME = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

// When deploying, set `site` to the public URL (e.g. https://dnd35.example.com).
// Left unset for local development.
export default defineConfig({
  // Fails the build if a page could run script the CSP would not allow (scripts/security-check.mjs).
  integrations: [securityCheck()],
  // Astro 7's default is 'jsx' (drops the space between inline elements); keep the HTML-aware
  // collapsing the pages were written for.
  compressHTML: true,
  vite: {
    plugins: [tailwindcss()],
    define: {
      __BUILD_NUMBER__: JSON.stringify(BUILD_NUMBER),
      __BUILD_SHA__: JSON.stringify(BUILD_SHA),
      __BUILD_TIME__: JSON.stringify(BUILD_TIME),
    },
    // Never inline small scripts (or assets) into the pages: the Content-Security-Policy in
    // functions/_middleware.js allows scripts from this site's own files only.
    // The browser targets Vite used before Vite 7 ("modules"): Vite 8's default drops Safari below
    // 16.4 (range media queries, unprefixed mask/hyphens), which would break the layout there.
    build: {
      assetsInlineLimit: 0,
      target: ['edge88', 'firefox78', 'chrome87', 'safari14'],
      cssTarget: ['edge88', 'firefox78', 'chrome87', 'safari14'],
    },
  },
});
