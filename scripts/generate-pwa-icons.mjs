import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const ROOT_DIR = process.cwd();
const SVG_PATH = path.join(ROOT_DIR, 'public/icon.svg');

function loadHiResColorSvgBuffer(renderSize = 1024) {
  const rawSvg = fs.readFileSync(SVG_PATH, 'utf8');
  const sizedSvg = rawSvg.replace(
    /width="100%"\s+height="100%"/,
    `width="${renderSize}" height="${renderSize}"`,
  );
  return Buffer.from(sizedSvg, 'utf8');
}

async function renderTransparentIcon(svgBuffer, outputPath, size) {
  await sharp(svgBuffer)
    .resize(size, size, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png({ compressionLevel: 9 })
    .toFile(outputPath);
}

async function renderAppleTouchIcon(svgBuffer, outputPath, size = 180) {
  const bg = { r: 248, g: 250, b: 252, alpha: 1 }; // #f8fafc
  const innerSize = Math.round(size * 0.72);
  const logo = await sharp(svgBuffer)
    .resize(innerSize, innerSize, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();

  await sharp({
    create: { width: size, height: size, channels: 4, background: bg },
  })
    .composite([{ input: logo, gravity: 'center' }])
    .flatten({ background: bg })
    .png({ compressionLevel: 9 })
    .toFile(outputPath);
}

async function generateIcons() {
  if (!fs.existsSync(SVG_PATH)) {
    throw new Error(`Không tìm thấy file SVG nguồn tại ${SVG_PATH}`);
  }

  const colorSvgBuffer = loadHiResColorSvgBuffer(1024);

  await Promise.all([
    renderTransparentIcon(colorSvgBuffer, path.join(ROOT_DIR, 'public/pwa-192x192.png'), 192),
    renderTransparentIcon(colorSvgBuffer, path.join(ROOT_DIR, 'public/pwa-512x512.png'), 512),
    renderTransparentIcon(colorSvgBuffer, path.join(ROOT_DIR, 'public/favicon.png'), 64),
    renderAppleTouchIcon(colorSvgBuffer, path.join(ROOT_DIR, 'public/apple-touch-icon.png'), 180),
  ]);

  console.log('✅ Generated transparent-background PWA icons in /public (no maskable border).');
}

generateIcons().catch((error) => {
  console.error('❌ Failed to generate PWA icons:', error);
  process.exit(1);
});
