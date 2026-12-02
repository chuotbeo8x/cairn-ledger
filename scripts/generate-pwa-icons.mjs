import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const ROOT_DIR = process.cwd();
const SVG_PATH = path.join(ROOT_DIR, 'public/icon.svg');
const ICONS_DIR = path.join(ROOT_DIR, 'public/icons');

function loadHiResSvgBuffer(renderSize = 1024) {
  const rawSvg = fs.readFileSync(SVG_PATH, 'utf8');
  // Replace percentage dimensions with explicit high-resolution pixel dimensions
  // so librsvg rasterizes vectors crisply before downsampling.
  const sizedSvg = rawSvg.replace(
    /width="100%"\s+height="100%"/,
    `width="${renderSize}" height="${renderSize}"`
  );
  return Buffer.from(sizedSvg, 'utf8');
}

async function renderIcon({
  svgBuffer,
  outputPath,
  size,
  paddingRatio = 0,
  background = { r: 0, g: 0, b: 0, alpha: 0 },
}) {
  const innerSize = Math.max(1, Math.round(size * (1 - paddingRatio * 2)));
  const resizedLogo = await sharp(svgBuffer)
    .resize(innerSize, innerSize, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();

  const pipeline = sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background,
    },
  }).composite([{ input: resizedLogo, gravity: 'center' }]);

  if (background.alpha === 1) {
    await pipeline.flatten({ background }).png({ compressionLevel: 9 }).toFile(outputPath);
  } else {
    await pipeline.png({ compressionLevel: 9 }).toFile(outputPath);
  }
}

async function generateIcons() {
  if (!fs.existsSync(SVG_PATH)) {
    throw new Error(`Không tìm thấy file SVG nguồn tại ${SVG_PATH}`);
  }

  fs.mkdirSync(ICONS_DIR, { recursive: true });
  const svgBuffer = loadHiResSvgBuffer(1024);

  // 192x192 standard PWA icon (purpose: any)
  await renderIcon({
    svgBuffer,
    outputPath: path.join(ICONS_DIR, 'fundhub-192.png'),
    size: 192,
    paddingRatio: 0.06,
  });

  // 512x512 standard PWA icon (purpose: any)
  await renderIcon({
    svgBuffer,
    outputPath: path.join(ICONS_DIR, 'fundhub-512.png'),
    size: 512,
    paddingRatio: 0.06,
  });

  // 512x512 maskable PWA icon (purpose: maskable) — solid white canvas + 15% safe-zone padding
  await renderIcon({
    svgBuffer,
    outputPath: path.join(ICONS_DIR, 'fundhub-maskable-512.png'),
    size: 512,
    paddingRatio: 0.15,
    background: { r: 255, g: 255, b: 255, alpha: 1 },
  });

  // 180x180 Apple Touch Icon — opaque white background + 12% padding for iOS home screen
  await renderIcon({
    svgBuffer,
    outputPath: path.join(ICONS_DIR, 'fundhub-apple-180.png'),
    size: 180,
    paddingRatio: 0.12,
    background: { r: 255, g: 255, b: 255, alpha: 1 },
  });

  // 64x64 PNG favicon fallback
  await renderIcon({
    svgBuffer,
    outputPath: path.join(ROOT_DIR, 'public/favicon.png'),
    size: 64,
    paddingRatio: 0.04,
  });

  console.log('✅ PWA icons successfully generated in /public/icons and /public/favicon.png!');
}

generateIcons().catch((error) => {
  console.error('❌ Failed to generate PWA icons:', error);
  process.exit(1);
});
