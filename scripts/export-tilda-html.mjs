import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DIST_ASSETS_DIR = path.join(DIST_DIR, 'assets');
const OUT_DIR = path.join(ROOT_DIR, 'exports');
const OUT_FILE = path.join(OUT_DIR, 'avpoliv-tilda.html');

const IMAGE_SPECS = [
  {
    urlPath: '/assets/aistudio/mjf_1a53acd2.jpg',
    filePath: path.join(ROOT_DIR, 'public/assets/aistudio/mjf_1a53acd2.jpg'),
    mime: 'image/jpeg',
    convertArgs: ['-resize', '256x256>', '-quality', '86', '-strip'],
    ext: 'jpg',
  },
  {
    urlPath: '/assets/aistudio/___________________ba22db7d.png',
    filePath: path.join(ROOT_DIR, 'public/assets/aistudio/___________________ba22db7d.png'),
    mime: 'image/png',
    convertArgs: ['-resize', 'x760>', '-strip'],
    ext: 'png',
  },
  {
    urlPath: '/src/assets/images/hero_irrigation_lawn_1797501487142.jpg',
    filePath: path.join(ROOT_DIR, 'src/assets/images/hero_irrigation_lawn_1797501487142.jpg'),
    mime: 'image/jpeg',
    convertArgs: ['-resize', '1280x1280>', '-quality', '80', '-strip'],
    ext: 'jpg',
  },
  {
    urlPath: '/src/assets/images/system_sprinkler_detail_1797501486476.jpg',
    filePath: path.join(ROOT_DIR, 'src/assets/images/system_sprinkler_detail_1797501486476.jpg'),
    mime: 'image/jpeg',
    convertArgs: ['-resize', '1200x1200>', '-quality', '80', '-strip'],
    ext: 'jpg',
  },
  {
    urlPath: '/src/assets/images/smart_controller_hub_1797501487660.jpg',
    filePath: path.join(ROOT_DIR, 'src/assets/images/smart_controller_hub_1797501487660.jpg'),
    mime: 'image/jpeg',
    convertArgs: ['-resize', '1200x1200>', '-quality', '80', '-strip'],
    ext: 'jpg',
  },
];

function escapeInlineScript(code) {
  return code.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineStyle(css) {
  return css.replace(/<\/style/gi, '<\\/style');
}

function optimizeImageToDataUri(spec, tmpDir, idx) {
  if (!fs.existsSync(spec.filePath)) {
    throw new Error(`Image not found: ${spec.filePath}`);
  }
  const outPath = path.join(tmpDir, `img-${idx}.${spec.ext}`);
  try {
    execFileSync('convert', [spec.filePath, ...spec.convertArgs, outPath], {
      stdio: 'ignore',
    });
    const bytes = fs.readFileSync(outPath);
    return `data:${spec.mime};base64,${bytes.toString('base64')}`;
  } catch {
    const bytes = fs.readFileSync(spec.filePath);
    return `data:${spec.mime};base64,${bytes.toString('base64')}`;
  }
}

function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found. Run "npm run build" first.');
  }

  const assetFiles = fs.readdirSync(DIST_ASSETS_DIR);
  const jsFiles = assetFiles.filter((f) => f.endsWith('.js'));
  const cssFiles = assetFiles.filter((f) => f.endsWith('.css'));

  if (jsFiles.length !== 1) {
    throw new Error(`Expected 1 JS bundle in dist/assets, found ${jsFiles.length}`);
  }
  if (cssFiles.length !== 1) {
    throw new Error(`Expected 1 CSS bundle in dist/assets, found ${cssFiles.length}`);
  }

  const rawHtml = fs.readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8');
  let jsCode = fs.readFileSync(path.join(DIST_ASSETS_DIR, jsFiles[0]), 'utf8');
  const cssCode = fs.readFileSync(path.join(DIST_ASSETS_DIR, cssFiles[0]), 'utf8');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avpoliv-tilda-'));
  try {
    for (let i = 0; i < IMAGE_SPECS.length; i++) {
      const spec = IMAGE_SPECS[i];
      const dataUri = optimizeImageToDataUri(spec, tmpDir, i);
      const count = jsCode.split(spec.urlPath).length - 1;
      jsCode = jsCode.replaceAll(spec.urlPath, () => dataUri);
      console.log(`Inlined ${spec.urlPath} (${count} refs, ${(dataUri.length / 1024).toFixed(1)} KB data URI)`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Strip external built module script & stylesheet tags and inline them directly.
  let outHtml = rawHtml
    .replace(/<link\s+rel="stylesheet"[^>]*href="\/assets\/[^"]+\.css"[^>]*>\s*/gi, '')
    .replace(/<script\s+type="module"[^>]*src="\/assets\/[^"]+\.js"[^>]*><\/script>\s*/gi, '');

  const inlineStyleTag = `    <style>\n${escapeInlineStyle(cssCode)}\n    </style>\n`;
  outHtml = outHtml.replace('</head>', () => `${inlineStyleTag}  </head>`);

  const inlineScriptTag = `    <script type="module">\n${escapeInlineScript(jsCode)}\n    </script>\n`;
  outHtml = outHtml.replace('</body>', () => `${inlineScriptTag}  </body>`);

  const bodyCloseCount = (outHtml.match(/<\/body>/gi) || []).length;
  const htmlCloseCount = (outHtml.match(/<\/html>/gi) || []).length;
  if (bodyCloseCount !== 1 || htmlCloseCount !== 1) {
    throw new Error(
      `Malformed HTML output: </body>=${bodyCloseCount}, </html>=${htmlCloseCount}`
    );
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, outHtml, 'utf8');

  const docsDir = path.join(ROOT_DIR, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  fs.writeFileSync(path.join(docsDir, 'index.html'), outHtml, 'utf8');

  const publicAudioDir = path.join(ROOT_DIR, 'public/audio');
  if (fs.existsSync(publicAudioDir)) {
    fs.cpSync(publicAudioDir, path.join(OUT_DIR, 'audio'), { recursive: true, force: true });
    fs.cpSync(publicAudioDir, path.join(docsDir, 'audio'), { recursive: true, force: true });
    console.log('Copied static MP3 audio tracks to exports/audio and docs/audio');
  }

  const sizeMb = (fs.statSync(OUT_FILE).size / (1024 * 1024)).toFixed(2);
  console.log(`Exported standalone Tilda HTML: ${OUT_FILE} (${sizeMb} MB)`);
  console.log(`Updated GitHub Pages copy: ${path.join(docsDir, 'index.html')} (${sizeMb} MB)`);
}

main();
