# PWA & Android Packaging Guide

## 1. Cache Versioning (`public/sw.js`)
Vite automatically hashes files inside `/assets/*` (cached with `immutable`). However, if you update **non-hashed files** such as `index.html`, `public/manifest.webmanifest`, `public/icons/*`, or `public/sw.js` itself:

1. Open `public/sw.js` and bump `const CACHE = 'crazylecturer-v1';` (for example, to `'crazylecturer-v2'`).
2. Redeploy to Netlify (`netlify.toml` serves `/sw.js` and `/manifest.webmanifest` with `Cache-Control: no-cache`).
3. Older caches are cleaned up automatically during the service worker `activate` event without forcing a mid-game reload.

## 2. Testing Installability & Offline Support
1. Build and preview locally or open `https://crazylex.netlify.app` in Chrome:
   ```bash
   npm run build
   npx vite preview --port 3000
   ```
   *(Note: Service workers only register in production builds where `import.meta.env.PROD` is true.)*
2. Open **Chrome DevTools → Application**:
   - **Manifest**: Confirm name (`Escape the Crazy Lecturer`), `display: fullscreen`, `orientation: landscape`, and that `icon-192.png`, `icon-512.png`, and `icon-maskable-512.png` load cleanly with no warnings.
   - **Service Workers**: Confirm `/sw.js` is activated and running for scope `/`.
   - Load the Title Screen once online, then check **Offline** in **Network** or **Service Workers**, reload the page, and verify both the Title Screen and starting a level still load offline.
3. Open **Chrome DevTools → Lighthouse**, select **Progressive Web App** (and/or run `pwa` audit), and confirm installability and service-worker checks pass.

## 3. Packaging Android APK / AAB with PWABuilder
1. Deploy the latest production build to `https://crazylex.netlify.app`.
2. Visit [https://www.pwabuilder.com](https://www.pwabuilder.com) and enter `https://crazylex.netlify.app`.
3. Click **Package for stores → Android** and review the manifest options (`fullscreen`, `landscape`, `#0e1114`).
4. Generate and download the Android zip package (which includes the `.apk` for sideloading, `.aab` for Google Play, signing keystore, and `assetlinks.json`).
5. **Important — Remove Browser Bar (TWA Verification)**:
   - Open the `assetlinks.json` generated inside the PWABuilder zip (containing your app's `package_name` and `sha256_cert_fingerprints`).
   - Replace `public/.well-known/assetlinks.json` in this repository with that file, commit, and redeploy to Netlify.
   - Verify `https://crazylex.netlify.app/.well-known/assetlinks.json` returns your JSON array with HTTP `200` (not the SPA HTML page).
6. For Google Play Store releases, upload the `.aab` file and store your signing keystore safely; if Google Play App Signing re-signs the app, add the Play Console SHA-256 fingerprint to `public/.well-known/assetlinks.json` as well.
