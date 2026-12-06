import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const ROOT_DIR = process.cwd();
const SOURCE_ICON = path.join(ROOT_DIR, 'public/icons/fundhub-512.png');
const RES_DIR = path.join(ROOT_DIR, 'android/app/src/main/res');

const MIPMAP_SPECS = [
  { folder: 'mipmap-mdpi', legacy: 48, foreground: 108 },
  { folder: 'mipmap-hdpi', legacy: 72, foreground: 162 },
  { folder: 'mipmap-xhdpi', legacy: 96, foreground: 216 },
  { folder: 'mipmap-xxhdpi', legacy: 144, foreground: 324 },
  { folder: 'mipmap-xxxhdpi', legacy: 192, foreground: 432 },
];

async function renderSquareLauncher(size, outPath) {
  const bg = { r: 248, g: 250, b: 252, alpha: 1 };
  const inner = Math.round(size * 0.78);
  const logo = await sharp(SOURCE_ICON)
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  await sharp({
    create: { width: size, height: size, channels: 4, background: bg },
  })
    .composite([{ input: logo, gravity: 'center' }])
    .flatten({ background: bg })
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

async function renderRoundLauncher(size, outPath) {
  const squareBuf = await (async () => {
    const bg = { r: 248, g: 250, b: 252, alpha: 1 };
    const inner = Math.round(size * 0.76);
    const logo = await sharp(SOURCE_ICON)
      .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    return sharp({
      create: { width: size, height: size, channels: 4, background: bg },
    })
      .composite([{ input: logo, gravity: 'center' }])
      .flatten({ background: bg })
      .png()
      .toBuffer();
  })();

  const circleSvg = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`,
  );

  await sharp(squareBuf)
    .composite([{ input: circleSvg, blend: 'dest-in' }])
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

async function renderAdaptiveForeground(size, outPath) {
  const safeInner = Math.round(size * 0.64);
  const logo = await sharp(SOURCE_ICON)
    .resize(safeInner, safeInner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  await sharp({
    create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: logo, gravity: 'center' }])
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

async function generateAndroidIcons() {
  if (!fs.existsSync(SOURCE_ICON)) {
    throw new Error(`Missing source icon at ${SOURCE_ICON}`);
  }
  if (!fs.existsSync(RES_DIR)) {
    throw new Error(`Android resources directory not found at ${RES_DIR}`);
  }

  for (const spec of MIPMAP_SPECS) {
    const dir = path.join(RES_DIR, spec.folder);
    fs.mkdirSync(dir, { recursive: true });
    await Promise.all([
      renderSquareLauncher(spec.legacy, path.join(dir, 'ic_launcher.png')),
      renderRoundLauncher(spec.legacy, path.join(dir, 'ic_launcher_round.png')),
      renderAdaptiveForeground(spec.foreground, path.join(dir, 'ic_launcher_foreground.png')),
    ]);
  }
  console.log('Generated FundHub Android launcher icons for mdpi..xxxhdpi');
}

await generateAndroidIcons();
