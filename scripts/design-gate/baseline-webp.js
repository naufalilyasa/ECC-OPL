'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launchBrowser } = require('./gate-engine');
const { loadBuildState, saveBuildState, sha256Buffer } = require('./build-state');

function isValidWebpBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
}

/**
 * Capture an approved section/page visual baseline as a compact tracked WebP
 * image under docs/design/baselines/<sectionId>.webp using Chromium's built-in
 * canvas WebP encoder (zero native external dependencies).
 */
async function captureWebpBaseline(options) {
  const {
    projectRoot,
    sectionId,
    target,
    sectionSelector = null,
    quality = 0.82,
    viewport = { width: 1280, height: 800 },
    browser: externalBrowser = null,
  } = options;

  const absProject = path.resolve(projectRoot);
  const targetUrl = /^https?:\/\//i.test(target) || /^file:\/\//i.test(target)
    ? target
    : pathToFileURL(path.resolve(absProject, target)).href;

  const ownedBrowser = !externalBrowser;
  const browser = externalBrowser || (await launchBrowser());
  try {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: 'load', timeout: 15000 });
    await page.waitForTimeout(100);

    const pngBuf = sectionSelector
      ? await page.locator(sectionSelector).first().screenshot({ type: 'png' })
      : await page.screenshot({ type: 'png', fullPage: true });

    const pngDataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`;
    const webpDataUrl = await page.evaluate(async ({ src, q }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return canvas.toDataURL('image/webp', q);
    }, { src: pngDataUrl, q: quality });

    await context.close();

    const base64 = webpDataUrl.replace(/^data:image\/webp;base64,/, '');
    const webpBuf = Buffer.from(base64, 'base64');
    if (!isValidWebpBuffer(webpBuf)) {
      throw new Error('Chromium canvas encoder did not return valid RIFF/WEBP bytes');
    }

    const outRel = path.join('docs', 'design', 'baselines', `${sectionId}.webp`);
    const outAbs = path.join(absProject, outRel);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, webpBuf);

    const webpSha256 = sha256Buffer(webpBuf);
    const state = loadBuildState(absProject);
    saveBuildState(absProject, {
      ...state,
      baselines: {
        ...(state.baselines || {}),
        [sectionId]: {
          format: 'webp',
          path: outRel,
          sha256: webpSha256,
          bytes: webpBuf.length,
          pngBytes: pngBuf.length,
          quality,
          capturedAt: new Date().toISOString(),
        },
      },
    });

    return {
      ok: true,
      sectionId,
      format: 'webp',
      path: outAbs,
      relPath: outRel,
      sha256: webpSha256,
      bytes: webpBuf.length,
      pngBytes: pngBuf.length,
      savingsPct: Number((((pngBuf.length - webpBuf.length) / Math.max(pngBuf.length, 1)) * 100).toFixed(1)),
    };
  } finally {
    if (ownedBrowser) await browser.close();
  }
}

module.exports = {
  isValidWebpBuffer,
  captureWebpBaseline,
};
