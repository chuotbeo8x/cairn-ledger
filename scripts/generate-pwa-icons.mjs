import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const ROOT_DIR = process.cwd();
const SVG_PATH = path.join(ROOT_DIR, 'public/icon.svg');
const ICONS_DIR = path.join(ROOT_DIR, 'public/icons');

// FundHub Brand Blue (#0080EE)
const BRAND_BLUE_HEX = '#0080EE';
const BRAND_BLUE_RGBA = { r: 0, g: 128, b: 238, alpha: 1 };

function loadHiResWhiteSvgBuffer(renderSize = 1024) {
  const rawSvg = fs.readFileSync(SVG_PATH, 'utf8');
  // Replace percentage dimensions with explicit high-resolution pixel dimensions
  // and recolor all brand paths to crisp pure white (#FFFFFF) for brand-blue icon backgrounds.
  const whiteSvg = rawSvg
    .replace(/width="100%"\s+height="100%"/, `width="${renderSize}" height="${renderSize}"`)
    .replace(/fill:rgb\([^)]+\);fill-opacity:[0-9.]+;/g, 'fill:#FFFFFF;fill-opacity:1;');
  return Buffer.from(whiteSvg, 'utf8');
}

function createRoundedBgSvg(size, radiusRatio, fillHex) {
  const r = Math.round(size * radiusRatio);
  return Buffer.from(
    `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">` +
      `<rect x="0" y="0" width="${size}" height="${size}" rx="${r}" ry="${r}" fill="${fillHex}" />` +
      `</svg>`,
    'utf8',
  );
}

async function renderSolidIcon({ svgBuffer, outputPath, size, paddingRatio = 0.16 }) {
  const innerSize = Math.max(1, Math.round(size * (1 - paddingRatio * 2)));
  const resizedLogo = await sharp(svgBuffer)
    .resize(innerSize, innerSize, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();

  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: BRAND_BLUE_RGBA,
    },
  })
    .composite([{ input: resizedLogo, gravity: 'center' }])
    .flatten({ background: BRAND_BLUE_RGBA })
    .png({ compressionLevel: 9 })
    .toFile(outputPath);
}

async function renderRoundedBadgeIcon({
  svgBuffer,
  outputPath,
  size,
  paddingRatio = 0.17,
  radiusRatio = 0.22,
}) {
  const innerSize = Math.max(1, Math.round(size * (1 - paddingRatio * 2)));
  const bgSvg = createRoundedBgSvg(size, radiusRatio, BRAND_BLUE_HEX);
  const resizedLogo = await sharp(svgBuffer)
    .resize(innerSize, innerSize, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();

  await sharp(bgSvg)
    .composite([{ input: resizedLogo, gravity: 'center' }])
    .png({ compressionLevel: 9 })
    .toFile(outputPath);
}

async function generateIcons() {
  if (!fs.existsSync(SVG_PATH)) {
    throw new Error(`Không tìm thấy file SVG nguồn tại ${SVG_PATH}`);
  }

  fs.mkdirSync(ICONS_DIR, { recursive: true });
  const whiteSvgBuffer = loadHiResWhiteSvgBuffer(1024);

  // 192x192 standard PWA icon (purpose: any) — rounded brand blue badge + white logo
  await renderRoundedBadgeIcon({
    svgBuffer: whiteSvgBuffer,
    outputPath: path.join(ICONS_DIR, 'fundhub-192.png'),
    size: 192,
    paddingRatio: 0.17,
    radiusRatio: 0.22,
  });

  // 512x512 standard PWA icon (purpose: any) — rounded brand blue badge + white logo
  await renderRoundedBadgeIcon({
    svgBuffer: whiteSvgBuffer,
    outputPath: path.join(ICONS_DIR, 'fundhub-512.png'),
    size: 512,
    paddingRatio: 0.17,
    radiusRatio: 0.22,
  });

  // 512x512 maskable PWA icon (purpose: maskable) — full-bleed #0080EE canvas + 18% safe-zone padding
  await renderSolidIcon({
    svgBuffer: whiteSvgBuffer,
    outputPath: path.join(ICONS_DIR, 'fundhub-maskable-512.png'),
    size: 512,
    paddingRatio: 0.18,
  });

  // 180x180 Apple Touch Icon — full-bleed opaque #0080EE background + 16% padding (iOS applies squircle mask)
  await renderSolidIcon({
    svgBuffer: whiteSvgBuffer,
    outputPath: path.join(ICONS_DIR, 'fundhub-apple-180.png'),
    size: 180,
    paddingRatio: 0.16,
  });

  // 64x64 PNG favicon fallback — rounded brand blue badge + white logo
  await renderRoundedBadgeIcon({
    svgBuffer: whiteSvgBuffer,
    outputPath: path.join(ROOT_DIR, 'public/favicon.png'),
    size: 64,
    paddingRatio: 0.15,
    radiusRatio: 0.22,
  });

  console.log('✅ Brand-blue + white PWA icons successfully generated in /public/icons and /public/favicon.png!');
}

generateIcons().catch((error) => {
  console.error('❌ Failed to generate PWA icons:', error);
  process.exit(1);
});
