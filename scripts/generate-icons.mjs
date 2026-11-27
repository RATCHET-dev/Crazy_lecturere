import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ICONS_DIR = path.join(ROOT, 'public', 'icons');
const SOURCE_SVG = path.join(ICONS_DIR, 'icon.svg');

const BG_COLOR = '#0e1114';

async function generateIcons() {
  if (!fs.existsSync(SOURCE_SVG)) {
    throw new Error(`Missing source icon SVG at ${SOURCE_SVG}`);
  }

  fs.mkdirSync(ICONS_DIR, { recursive: true });
  const svgBuffer = fs.readFileSync(SOURCE_SVG);

  // Standard 192x192 and 512x512 icons
  await sharp(svgBuffer, { density: 300 })
    .resize(192, 192)
    .png({ compressionLevel: 9 })
    .toFile(path.join(ICONS_DIR, 'icon-192.png'));

  await sharp(svgBuffer, { density: 300 })
    .resize(512, 512)
    .png({ compressionLevel: 9 })
    .toFile(path.join(ICONS_DIR, 'icon-512.png'));

  // Maskable 512x512 with ~20% safe padding around the artwork (308x308 artwork centered on 512x512)
  const innerSize = 308;
  const safeOffset = Math.floor((512 - innerSize) / 2);
  const innerArtwork = await sharp(svgBuffer, { density: 300 })
    .resize(innerSize, innerSize)
    .png()
    .toBuffer();

  await sharp({
    create: {
      width: 512,
      height: 512,
      channels: 4,
      background: BG_COLOR,
    },
  })
    .composite([{ input: innerArtwork, left: safeOffset, top: safeOffset }])
    .png({ compressionLevel: 9 })
    .toFile(path.join(ICONS_DIR, 'icon-maskable-512.png'));

  // Apple touch icon (180x180)
  await sharp(svgBuffer, { density: 300 })
    .resize(180, 180)
    .png({ compressionLevel: 9 })
    .toFile(path.join(ICONS_DIR, 'apple-touch-icon.png'));

  console.log('Generated PWA icons in public/icons/: icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png');
}

generateIcons().catch((err) => {
  console.error('Icon generation failed:', err);
  process.exit(1);
});
