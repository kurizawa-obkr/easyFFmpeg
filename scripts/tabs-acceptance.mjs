/**
 * 多 Tab / 多文件 / 独立批处理验收。
 *
 * 前置条件：
 *   - `npm run build`；
 *   - 服务运行在 http://127.0.0.1:6767；
 *   - 已执行 `node scripts/make-fixtures.mjs`。
 *
 * 运行：node scripts/tabs-acceptance.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FFPROBE, FIXTURES, ROOT } from './runtime.mjs';

const BASE = process.env.API_BASE ?? 'http://127.0.0.1:6767';
const DEBUG_PORT = Number(process.env.TABS_DEBUG_PORT ?? 9231);
const EDGE =
  process.env.EDGE_PATH ??
  [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].find((candidate) => candidate);

const PROFILE = path.join(FIXTURES, 'edge-profile-tabs-acceptance');
const DOWNLOADS = path.join(FIXTURES, 'downloads-tabs');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];

function pass(name, detail) {
  checks.push({ name, detail });
  console.log(`  PASS ${name}${detail ? `: ${JSON.stringify(detail)}` : ''}`);
}

function runProcess(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function probe(file) {
  const { code, stdout, stderr } = await runProcess(FFPROBE, [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    file,
  ]);
  if (code !== 0) throw new Error(`ffprobe 失败：${stderr}`);
  return JSON.parse(stdout);
}

async function ensureEdge() {
  if (!EDGE) throw new Error('未找到 Edge；可通过 EDGE_PATH 指定 msedge.exe');
  await access(EDGE);
}

async function waitCdp() {
  const end = Date.now() + 20_000;
  const bases = [`http://127.0.0.1:${DEBUG_PORT}`, `http://[::1]:${DEBUG_PORT}`];
  while (Date.now() < end) {
    for (const base of bases) {
      try {
        const response = await fetch(`${base}/json/version`);
        if (response.ok) return base;
      } catch {
        // Edge 尚未准备好。
      }
    }
    await sleep(200);
  }
  throw new Error('等待 Edge CDP 超时');
}

async function main() {
  await ensureEdge();
  const health = await fetch(`${BASE}/api/health`);
  assert.equal(health.status, 200, `服务未运行在 ${BASE}`);

  const required = [
    'source.mp3',
    'video-aac.mp4',
    'image-photo.png',
    'image-upscale.png',
    'image-photo.bmp',
    'image-alpha.png',
    'not-media.txt',
  ];
  for (const name of required) {
    await access(path.join(FIXTURES, name)).catch(() => {
      throw new Error(`缺少 fixture ${name}，请先运行 node scripts/make-fixtures.mjs`);
    });
  }
  await rm(DOWNLOADS, { recursive: true, force: true });
  await mkdir(DOWNLOADS, { recursive: true });
  await rm(PROFILE, { recursive: true, force: true });

  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-allow-origins=*',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--window-size=1280,2400',
      `${BASE}/`,
    ],
    { stdio: 'ignore', windowsHide: true },
  );

  let ws;
  try {
    const cdp = await waitCdp();
    let page;
    for (let index = 0; index < 60 && !page; index += 1) {
      const pages = await (await fetch(`${cdp}/json/list`)).json();
      page = pages.find((item) => item.type === 'page' && item.url.startsWith(BASE));
      if (!page) await sleep(200);
    }
    if (!page) throw new Error('没有找到 Edge 页面');

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    let nextId = 0;
    const pending = new Map();
    const exceptions = [];
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const entry = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
        else entry.resolve(message.result);
      }
      if (message.method === 'Runtime.exceptionThrown') {
        exceptions.push(message.params.exceptionDetails.text ?? 'exception');
      }
    });

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('DOM.enable');
    await send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: DOWNLOADS,
    });
    await send('Page.navigate', { url: `${BASE}/` });
    await sleep(1000);

    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? '页面执行失败');
      return result.result.value;
    };

    const waitFor = async (expression, label, timeoutMs = 120_000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        const value = await evaluate(expression);
        if (value) return value;
        await sleep(200);
      }
      throw new Error(`等待超时：${label}`);
    };

    const setFiles = async (names) => {
      const { root } = await send('DOM.getDocument', { depth: -1 });
      const { nodeId } = await send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '#file-input',
      });
      if (!nodeId) throw new Error('没有找到文件输入框');
      await send('DOM.setFileInputFiles', {
        nodeId,
        files: names.map((name) => path.join(FIXTURES, name)),
      });
    };

    const click = async (selector) => {
      const clicked = await evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return false;
        element.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`无法点击 ${selector}`);
    };

    const tabInfo = async () =>
      evaluate(`(() => Object.fromEntries([...document.querySelectorAll('[data-tab]')].map((element) => [element.dataset.tab, {
        count: Number(element.dataset.count),
        phase: element.dataset.tabPhase,
        text: element.innerText,
      }])))()`);

    const screenshot = async (name) => {
      await evaluate('window.scrollTo(0, 0)');
      await sleep(700);
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(path.join(ROOT, 'docs', name), Buffer.from(shot.data, 'base64'));
    };

    const clearDownloads = async () => {
      await rm(DOWNLOADS, { recursive: true, force: true });
      await mkdir(DOWNLOADS, { recursive: true });
    };

    const listDownloads = async () => {
      try {
        return (await readdir(DOWNLOADS)).filter((name) => !name.endsWith('.crdownload'));
      } catch {
        return [];
      }
    };

    const waitDownloads = async (count, label, timeoutMs = 60_000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        const files = await listDownloads();
        if (files.length >= count) {
          await sleep(250);
          return listDownloads();
        }
        await sleep(200);
      }
      throw new Error(`等待自动下载超时：${label}；已有 ${(await listDownloads()).join(', ')}`);
    };

    const reloadPage = async (label) => {
      await send('Page.reload', { ignoreCache: true });
      await waitFor(`document.querySelector('[data-dropzone]') !== null`, `${label} 页面加载`);
      await waitFor(
        `document.querySelector('[data-tab="audio"]')?.dataset.count === '0'`,
        `${label} 重置`,
      );
    };

    await waitFor(`document.querySelector('[data-dropzone]') !== null`, '页面加载');
    const layout = await evaluate(`(() => {
      const left = document.querySelector('[data-layout="queue"]');
      const right = document.querySelector('[data-layout="workspace"]');
      const tabs = left?.querySelector('[role="tablist"]');
      const upload = left?.querySelector('[data-action="upload"]');
      const progress = right?.querySelector('[data-overall-progress]');
      const placeholder = right?.querySelector('[data-params-placeholder]');
      const about = document.querySelector('[data-action="about"]');
      const clear = document.querySelector('[data-action="clear-all"]');
      const body = document.body.innerText;
      const l = left?.getBoundingClientRect();
      const r = right?.getBoundingClientRect();
      return {
        hasLeft: Boolean(left),
        hasRight: Boolean(right),
        columns: Boolean(l && r && l.right <= r.left + 1),
        hasTabs: Boolean(tabs),
        hasUpload: Boolean(upload),
        progress: progress?.getAttribute('data-overall-progress'),
        progressBeforeParams: Boolean(
          progress && placeholder && progress.getBoundingClientRect().bottom <= placeholder.getBoundingClientRect().top + 1,
        ),
        about: about?.textContent?.trim(),
        clearAll: Boolean(clear),
        hero: body.includes('FFmpeg Web GUI · Prototype') || body.includes('一次拖入多个文件，按'),
        footer: body.includes('每个 Tab 内按顺序处理') || body.includes('Node.js + Express'),
      };
    })()`);
    assert.equal(layout.hasLeft, true);
    assert.equal(layout.hasRight, true);
    assert.equal(layout.columns, true, '桌面宽度下未形成左右分栏');
    assert.equal(layout.hasTabs, true, '左栏缺少分类 Tab');
    assert.equal(layout.hasUpload, true, '左栏缺少上传按钮');
    assert.equal(layout.progress, '0');
    assert.equal(layout.progressBeforeParams, true, '右栏进度不在参数之前');
    assert.equal(layout.about, '关于');
    assert.equal(layout.clearAll, false, '不应存在清空全部按钮');
    assert.equal(layout.hero, false, 'Hero 文本仍存在');
    assert.equal(layout.footer, false, 'footer 文本仍存在');
    pass('左右分栏、左栏结构、关于按钮与文本清理', layout);

    const tabStyle = await evaluate(`(() => {
      const tabs = [...document.querySelectorAll('[data-tab]')];
      const active = document.querySelector('[data-tab="audio"]');
      const underline = active?.querySelector('[data-tab-underline]');
      const cs = getComputedStyle(active);
      const font = Number.parseFloat(cs.fontSize);
      const widths = tabs.map((tab) => tab.getBoundingClientRect().width);
      const card = document.querySelector('.card');
      const cardStyle = getComputedStyle(card);
      const tabBar = document.querySelector('[role="tablist"]')?.parentElement;
      const tabBarStyle = tabBar ? getComputedStyle(tabBar) : null;
      const avatar = document.querySelector('.avatar-ring');
      const avatarStyle = avatar ? getComputedStyle(avatar) : null;
      return {
        equalWidth: Math.max(...widths) - Math.min(...widths) <= 1,
        background: cs.backgroundColor,
        paddingTop: Number.parseFloat(cs.paddingTop),
        paddingBottom: Number.parseFloat(cs.paddingBottom),
        font,
        underlineColor: underline ? getComputedStyle(underline).backgroundColor : null,
        underlineWidth: underline?.getBoundingClientRect().width ?? 0,
        tabWidth: active?.getBoundingClientRect().width ?? 0,
        idleDots: document.querySelectorAll('[data-tab-dot]').length,
        body: getComputedStyle(document.body).backgroundColor,
        cardBorderColor: cardStyle.borderTopColor,
        cardBorderWidth: cardStyle.borderTopWidth,
        cardShadow: cardStyle.boxShadow,
        tabBarBorderColor: tabBarStyle?.borderBottomColor ?? null,
        avatarBorderColor: avatarStyle?.borderTopColor ?? null,
        avatarBorderWidth: avatarStyle?.borderTopWidth ?? null,
        avatarShadow: avatarStyle?.boxShadow ?? null,
      };
    })()`);
    assert.equal(tabStyle.equalWidth, true, '三个 Tab 宽度不一致');
    assert.equal(tabStyle.background, 'rgba(0, 0, 0, 0)', '选中 Tab 不应有填充背景');
    assert.ok(Math.abs(tabStyle.paddingTop - tabStyle.font) <= 1, 'Tab 上 padding 不是 1em');
    assert.ok(Math.abs(tabStyle.paddingBottom - tabStyle.font) <= 1, 'Tab 下 padding 不是 1em');
    assert.equal(tabStyle.underlineColor, 'rgb(19, 78, 74)', '选中下划线不是 teal-900');
    assert.ok(tabStyle.underlineWidth < tabStyle.tabWidth, '下划线不应铺满整个 Tab');
    assert.equal(tabStyle.idleDots, 0, '无任务时不应显示状态圆点');
    assert.equal(tabStyle.body, 'rgb(255, 255, 255)', '页面底色不是白色');
    assert.equal(tabStyle.cardBorderColor, 'rgb(6, 182, 212)', '卡片主描边不是 cyan-500');
    assert.equal(tabStyle.cardBorderWidth, '1px', '卡片描边不是 1px');
    assert.match(tabStyle.cardShadow, /rgba\(13, 148, 136, 0\.08\)/, '卡片阴影不是青调 soft');
    assert.equal(tabStyle.tabBarBorderColor, 'rgb(165, 243, 252)', 'Tab 中分隔线不是 cyan-200');
    assert.equal(tabStyle.avatarBorderColor, 'rgb(255, 255, 255)', '头像圈不是白色');
    assert.equal(tabStyle.avatarBorderWidth, '3px', '头像圈不是 3px');
    assert.match(tabStyle.avatarShadow, /rgba\(13, 148, 136, 0\.18\)/, '头像阴影不是青调');
    pass('三色配色、描边、阴影与极简 Tab', tabStyle);

    await setFiles([
      'source.mp3',
      'video-aac.mp4',
      'image-photo.png',
      'image-upscale.png',
      'not-media.txt',
    ]);
    await waitFor(`document.querySelector('[data-tab="image"]')?.dataset.count === '2'`, '多文件上传完成');
    await waitFor(`document.body.innerText.includes('not-media.txt')`, '非法类型错误');

    const initialTabs = await tabInfo();
    assert.deepEqual(
      {
        audio: initialTabs.audio.count,
        video: initialTabs.video.count,
        image: initialTabs.image.count,
      },
      { audio: 1, video: 1, image: 2 },
      '媒体类型未正确分 Tab',
    );
    assert.match(initialTabs.audio.text, /音频/);
    assert.match(initialTabs.video.text, /视频/);
    assert.match(initialTabs.image.text, /图片/);
    assert.equal(initialTabs.audio.phase, 'idle');
    assert.equal(initialTabs.video.phase, 'idle');
    assert.equal(initialTabs.image.phase, 'idle');
    const failureBody = await evaluate('document.body.innerText');
    assert.match(failureBody, /以下文件未加入队列/);
    assert.match(failureBody, /not-media\.txt/);
    assert.match(failureBody, /不支持的文件类型：\.txt/);
    const audioRows = await evaluate(
      `(() => [...document.querySelectorAll('[data-file-key]')].map((row) => row.innerText))()`,
    );
    assert.ok(audioRows.every((text) => !text.includes('image-photo.png')));
    pass('混合类型按音频/视频/图片分 Tab，非法 .txt 被拦截', {
      counts: { audio: 1, video: 1, image: 2 },
    });
    await screenshot('ui-tabs-queue.png');

    // 图片 Tab 启动较慢的 waifu2x 批次。
    await click('[data-tab="image"]');
    await waitFor(
      `document.querySelector('[data-tab="image"][aria-selected="true"]') !== null`,
      '图片 Tab',
    );
    const imageOrder = await evaluate(
      `(() => [...document.querySelectorAll('[data-file-key]')].map((row) => row.querySelector('p')?.textContent?.trim() ?? ''))()`,
    );
    assert.deepEqual(imageOrder, ['image-upscale.png', 'image-photo.png'], '队列未按上后下先显示');
    const queueBody = await evaluate('document.body.innerText');
    assert.doesNotMatch(queueBody, /文件队列/);
    assert.doesNotMatch(queueBody, /个文件 · 合计/);
    await clearDownloads();
    await click('[data-operation-id="image.upscale"]');
    await waitFor(
      `document.querySelector('button[type="submit"]')?.innerText.includes('开始处理')`,
      '图片提交按钮',
    );
    const submitRect = await evaluate(`(() => {
      const button = document.querySelector('button[type="submit"]');
      const rect = button.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
        base: getComputedStyle(button).backgroundColor,
        color: getComputedStyle(button).color };
    })()`);
    assert.equal(submitRect.base, 'rgb(19, 78, 74)', '主按钮背景不是 teal-900');
    assert.equal(submitRect.color, 'rgb(103, 232, 249)', '主按钮文字不是 cyan-300');
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: submitRect.x,
      y: submitRect.y,
    });
    await sleep(180);
    const hoverBackground = await evaluate(
      `getComputedStyle(document.querySelector('button[type="submit"]')).backgroundColor`,
    );
    assert.notEqual(hoverBackground, submitRect.base, '主按钮 hover 背景未变化');
    assert.match(hoverBackground, /^rgba\(19, 78, 74, 0\.\d+\)$/, '主按钮 hover 未浅色化');
    const hoverAlpha = Number(hoverBackground.match(/,\s*([0-9.]+)\)$/)?.[1] ?? '1');
    assert.ok(hoverAlpha < 1 && hoverAlpha >= 0.7, `hover 背景透明度异常：${hoverBackground}`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
    await click('button[type="submit"]');
    await waitFor(
      `document.querySelector('[data-tab="image"]')?.dataset.tabPhase === 'working'`,
      '图片 Tab 工作中',
    );
    const imageWorkingTabs = await tabInfo();
    assert.equal(imageWorkingTabs.image.phase, 'working');
    assert.equal(imageWorkingTabs.audio.phase, 'idle');
    assert.ok(!imageWorkingTabs.image.text.includes('工作中'), 'Tab 不应显示状态文字');

    // 音频 Tab 独立启动，应该先于图片完成。
    await click('[data-tab="audio"]');
    await waitFor(
      `document.querySelector('[data-tab="audio"][aria-selected="true"]') !== null`,
      '音频 Tab',
    );
    await click('[data-operation-id="audio.convert"]');
    await waitFor(
      `document.querySelector('button[type="submit"]')?.innerText.includes('开始处理')`,
      '音频提交按钮',
    );
    await click('button[type="submit"]');
    await waitFor(
      `(() => {
        const audio = document.querySelector('[data-tab="audio"]');
        const image = document.querySelector('[data-tab="image"]');
        return audio?.dataset.tabPhase === 'done' && image?.dataset.tabPhase === 'working';
      })()`,
      '音频先完成、图片仍在工作',
      180_000,
    );
    const midTabs = await tabInfo();
    assert.equal(midTabs.audio.phase, 'done');
    assert.equal(midTabs.image.phase, 'working');
    assert.equal(midTabs.video.phase, 'idle');
    assert.ok(!midTabs.audio.text.includes('已完成'), 'Tab 不应显示状态文字');
    const phaseDots = await evaluate(`(() => {
      const read = (type) => {
        const dot = document.querySelector('[data-tab="' + type + '"] [data-tab-dot]');
        if (!dot) return null;
        return {
          phase: dot.dataset.tabDot,
          className: dot.className,
          text: dot.textContent,
          centerOffset: dot.getBoundingClientRect().top +
            dot.getBoundingClientRect().height / 2 -
            document.querySelector('[data-tab="' + type + '"]').getBoundingClientRect().top,
          tabFont: Number.parseFloat(getComputedStyle(document.querySelector('[data-tab="' + type + '"]')).fontSize),
        };
      };
      return { audio: read('audio'), image: read('image'), video: read('video') };
    })()`);
    assert.equal(phaseDots.audio.phase, 'done');
    assert.match(phaseDots.audio.className, /bg-emerald-500/);
    assert.equal(phaseDots.audio.text, '');
    assert.equal(phaseDots.image.phase, 'working');
    assert.match(phaseDots.image.className, /bg-blue-500/);
    assert.equal(phaseDots.image.text, '');
    assert.equal(phaseDots.video, null, 'idle Tab 不应显示圆点');
    assert.ok(Math.abs(phaseDots.audio.centerOffset - phaseDots.audio.tabFont / 2) <= 1.5);
    assert.ok(Math.abs(phaseDots.image.centerOffset - phaseDots.image.tabFont / 2) <= 1.5);
    pass('音频/图片批次独立并发，Tab 状态圆点正确', {
      audio: midTabs.audio.phase,
      image: midTabs.image.phase,
      video: midTabs.video.phase,
    });
    await screenshot('ui-tabs-parallel.png');

    await waitFor(
      `document.querySelector('[data-tab="image"]')?.dataset.tabPhase === 'done'`,
      '图片 Tab 完成',
      300_000,
    );
    await click('[data-tab="image"]');
    await waitFor(`document.querySelector('[data-overall-progress="100"]') !== null`, '图片总进度 100');
    const imageBody = await evaluate('document.body.innerText');
    assert.match(imageBody, /总进度/);
    assert.match(imageBody, /完成 2/);
    assert.doesNotMatch(imageBody, /输出：/);
    assert.equal(
      await evaluate(`document.querySelectorAll('a[href*="/download"]').length`),
      0,
      '完成后不应保留下载按钮',
    );
    const doneRows = await evaluate(
      `(() => [...document.querySelectorAll('[data-file-status="done"]')].map((row) => ({ text: row.innerText, className: row.className })))()`,
    );
    assert.equal(doneRows.length, 2);
    for (const row of doneRows) {
      assert.match(row.text, /KB|MB/);
      assert.match(row.className, /grayscale/);
      assert.match(row.className, /opacity-60/);
    }

    const downloaded = await waitDownloads(3, '图片图片 + 音频自动下载');
    assert.ok(downloaded.includes('image-photo.png'), `缺少 image-photo.png：${downloaded}`);
    assert.ok(downloaded.includes('image-upscale.png'), `缺少 image-upscale.png：${downloaded}`);
    assert.ok(downloaded.includes('source.wav'), `缺少 source.wav：${downloaded}`);

    const imagePhotoProbe = await probe(path.join(DOWNLOADS, 'image-photo.png'));
    const imageUpscaleProbe = await probe(path.join(DOWNLOADS, 'image-upscale.png'));
    const dimensions = [imagePhotoProbe, imageUpscaleProbe]
      .map((probed) => {
        const stream = (probed.streams ?? []).find((item) => item.codec_type === 'video');
        assert.ok(stream, '图片输出缺少视频/图片流');
        assert.equal(stream.codec_name, 'png');
        return `${stream.width}x${stream.height}`;
      })
      .sort();
    assert.deepEqual(dimensions, ['1024x1024', '2048x1536']);
    pass('图片 Tab 总进度 100%，完成后自动下载且尺寸正确', {
      dimensions,
      downloads: downloaded,
    });
    await screenshot('ui-tabs-done.png');

    await click('[data-tab="audio"]');
    await waitFor(`document.querySelector('[data-overall-progress="100"]') !== null`, '音频总进度 100');
    const audioRowText = await evaluate(
      `document.querySelector('[data-file-status="done"]')?.innerText ?? ''`,
    );
    assert.match(audioRowText, /source\.wav/);
    assert.doesNotMatch(audioRowText, /source\.mp3/);
    const audioProbe = await probe(path.join(DOWNLOADS, 'source.wav'));
    const audioStream = (audioProbe.streams ?? []).find(
      (item) => item.codec_type === 'audio',
    );
    assert.ok(audioStream);
    assert.match(String(audioStream.codec_name), /^pcm_/);
    pass('音频 Tab 总进度 100%，输出信息与自动下载正确', {
      codec: audioStream.codec_name,
    });

    // 视频 Tab 也能独立选择音轨提取操作。
    await click('[data-tab="video"]');
    await waitFor(
      `document.querySelector('[data-tab="video"][aria-selected="true"]') !== null`,
      '视频 Tab',
    );
    await click('[data-operation-id="audio.extract"]');
    await waitFor(
      `document.querySelector('button[type="submit"]')?.innerText.includes('开始处理')`,
      '视频提交按钮',
    );
    await click('button[type="submit"]');
    await waitFor(
      `document.querySelector('[data-tab="video"]')?.dataset.tabPhase === 'done'`,
      '视频 Tab 完成',
      180_000,
    );
    await waitFor(
      `document.querySelector('[data-overall-progress="100"]') !== null`,
      '视频总进度 100',
    );
    const allDownloads = await waitDownloads(4, '视频自动下载');
    assert.ok(allDownloads.includes('video-aac.m4a'), `缺少 video-aac.m4a：${allDownloads}`);
    const videoProbe = await probe(path.join(DOWNLOADS, 'video-aac.m4a'));
    const videoStream = (videoProbe.streams ?? []).find(
      (item) => item.codec_type === 'audio',
    );
    assert.ok(videoStream);
    assert.equal(videoStream.codec_name, 'aac');
    const videoRowText = await evaluate(
      `document.querySelector('[data-file-status="done"]')?.innerText ?? ''`,
    );
    assert.match(videoRowText, /video-aac\.m4a/);
    pass('视频 Tab 独立完成音轨提取并自动下载', { codec: videoStream.codec_name });

    // 重载页面后，同一图片 Tab 内 PNG 正常、BMP 被单独拦截。
    await reloadPage('视频批次后');
    await setFiles(['image-photo.png', 'image-photo.bmp']);
    await waitFor(`document.querySelector('[data-tab="image"]')?.dataset.count === '2'`, 'BMP 批次上传');
    await clearDownloads();
    await click('[data-tab="image"]');
    await click('[data-operation-id="image.upscale"]');
    await waitFor(
      `document.querySelector('button[type="submit"]')?.innerText.includes('开始处理')`,
      'BMP 批次提交按钮',
    );
    const mismatchHint = await evaluate('document.body.innerText');
    assert.match(mismatchHint, /类型不匹配/);
    await click('button[type="submit"]');
    await waitFor(`document.querySelector('[data-file-status="blocked"]') !== null`, 'BMP 被拦截');
    const blockedText = await evaluate(
      `document.querySelector('[data-file-status="blocked"]').innerText`,
    );
    assert.match(blockedText, /BMP/);
    assert.match(blockedText, /当前操作不支持 BMP 文件/);
    await waitFor(
      `document.querySelector('[data-tab="image"]')?.dataset.tabPhase === 'done'`,
      'BMP 批次完成',
      300_000,
    );
    const blockedBody = await evaluate('document.body.innerText');
    assert.match(blockedBody, /拦截 1/);
    assert.doesNotMatch(blockedBody, /输出：/);
    const blockedDownloads = await waitDownloads(1, 'BMP 批次仅 PNG 自动下载');
    assert.deepEqual(blockedDownloads, ['image-photo.png']);
    const blockedProbe = await probe(path.join(DOWNLOADS, 'image-photo.png'));
    const blockedStream = (blockedProbe.streams ?? []).find(
      (item) => item.codec_type === 'video',
    );
    assert.equal(blockedStream?.width, 2048);
    assert.equal(blockedStream?.height, 1536);
    pass('同一 Tab 内 PNG 正常转换并自动下载、BMP 类型错误被拦截', {
      blocked: true,
      downloads: blockedDownloads,
    });
    await screenshot('ui-tabs-blocked.png');

    // 重载后验证页面内多文件拖放；事件派发到左栏 Tab 子元素，验证整个左栏可拖放。
    await reloadPage('BMP 批次后');
    const base64 = (await readFile(path.join(FIXTURES, 'image-alpha.png'))).toString('base64');
    await evaluate(`(() => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(base64)}), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'drop-a.png', { type: 'image/png' }));
      transfer.items.add(new File([bytes], 'drop-b.png', { type: 'image/png' }));
      const zone = document.querySelector('[data-tab="image"]');
      zone.dispatchEvent(new DragEvent('dragenter', { bubbles: true, dataTransfer: transfer }));
      zone.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: transfer }));
      zone.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
    })()`);
    await waitFor(
      `document.querySelector('[data-tab="image"]')?.dataset.count === '2'`,
      '拖放文件进入图片 Tab',
      120_000,
    );
    const dropRows = await evaluate(
      `(() => [...document.querySelectorAll('[data-file-key]')].map((row) => row.innerText))()`,
    );
    assert.equal(dropRows.length, 2);
    assert.ok(dropRows.some((text) => text.includes('drop-a.png')));
    assert.ok(dropRows.some((text) => text.includes('drop-b.png')));
    pass('拖放多个文件进入同一 Tab', { files: ['drop-a.png', 'drop-b.png'] });
    await screenshot('ui-tabs-dnd.png');

    await reloadPage('拖放测试后');
    assert.deepEqual(exceptions, [], `浏览器异常：${exceptions.join('; ')}`);
    pass('浏览器无 JS 异常', exceptions.length);

    console.log('\n================ 多 Tab 验收汇总 ================');
    for (const check of checks) console.log(`PASS  ${check.name}`);
    console.log(`\n${checks.length}/${checks.length} checks passed`);
    ws.close();
  } finally {
    edge.kill();
    await sleep(500);
    await rm(PROFILE, { recursive: true, force: true }).catch(() => {});
  }
}

await main();
