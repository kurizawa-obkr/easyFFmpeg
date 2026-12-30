/**
 * 加密音频 / APE / copy-convert UI 验收。
 *
 * 前置条件：
 *   - `npm run build`；
 *   - 服务运行在 http://127.0.0.1:6767；
 *   - .test-artifacts 下已有 unlock-tone.ncm、sample.ape、video-aac.mp4。
 *
 * 运行：node scripts/unlock-ui-acceptance.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FIXTURES, ROOT } from './runtime.mjs';

const BASE = process.env.API_BASE ?? 'http://127.0.0.1:6767';
const DEBUG_PORT = Number(process.env.UNLOCK_DEBUG_PORT ?? 9234);
const EDGE =
  process.env.EDGE_PATH ??
  [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].find((candidate) => candidate);
const PROFILE = path.join(FIXTURES, 'edge-profile-unlock-acceptance');
const DOWNLOADS = path.join(FIXTURES, 'downloads-unlock');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];

function pass(name, detail) {
  checks.push({ name, detail });
  console.log(`  PASS ${name}${detail ? `: ${JSON.stringify(detail)}` : ''}`);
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
  for (const name of ['unlock-tone.ncm', 'sample.ape', 'video-aac.mp4']) {
    await access(path.join(FIXTURES, name)).catch(() => {
      throw new Error(`缺少 fixture ${name}`);
    });
  }
  await rm(PROFILE, { recursive: true, force: true });
  await rm(DOWNLOADS, { recursive: true, force: true });
  await mkdir(DOWNLOADS, { recursive: true });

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

    const setSelect = async (id, value) => {
      const changed = await evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(id)});
        if (!element) return false;
        element.value = ${JSON.stringify(value)};
        element.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      if (!changed) throw new Error(`无法设置 ${id}`);
    };

    const removeReady = async (label) => {
      await waitFor(
        `document.querySelector('[data-file-status="ready"] button') !== null`,
        `${label} 移除按钮`,
      );
      await click('[data-file-status="ready"] button');
      await waitFor(
        `document.querySelector('[data-tab="audio"]')?.dataset.count === '0'`,
        `${label} 移除完成`,
      );
    };

    const screenshot = async (name) => {
      await evaluate('window.scrollTo(0, 0)');
      await sleep(700);
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(path.join(ROOT, 'docs', name), Buffer.from(shot.data, 'base64'));
    };

    await waitFor(`document.querySelector('[data-dropzone]') !== null`, '页面加载');
    await setFiles(['unlock-tone.ncm']);
    await waitFor(
      `document.querySelector('[data-tab="audio"]')?.dataset.count === '1'`,
      'NCM 上传',
    );
    await waitFor(`document.querySelector('#param-mode') !== null`, '解密模式表单');
    assert.equal(await evaluate(`document.querySelector('#param-mode')?.value`), 'copy');
    pass('NCM 上传后默认 Stream Copy 模式', {
      mode: await evaluate(`document.querySelector('#param-mode')?.value`),
    });
    await screenshot('ui-decrypt-modes.png');

    await setSelect('#param-mode', 'convert');
    await waitFor(`document.querySelector('#param-format') !== null`, '转换目标格式');
    assert.match(await evaluate('document.body.innerText'), /有损 → 无损/);
    await setSelect('#param-format', 'mp3');
    await waitFor(
      `document.body.innerText.includes('有损 → 有损')`,
      '有损互转警告',
    );
    pass('解密转换模式显示有损警告', { format: 'mp3' });
    await screenshot('ui-lossy-warning.png');

    await setSelect('#param-format', 'wav');
    await waitFor(
      `document.body.innerText.includes('有损 → 无损')`,
      '有损转无损警告',
    );
    pass('解密转换模式显示有损转无损警告', { format: 'wav' });

    await removeReady('NCM');
    await setFiles(['sample.ape']);
    await waitFor(
      `document.querySelector('[data-tab="audio"]')?.dataset.count === '1'`,
      'APE 上传',
      180_000,
    );
    await waitFor(`document.querySelector('#param-format') !== null`, 'APE 转换表单');
    const apeBody = await evaluate('document.body.innerText');
    assert.match(apeBody, /APE/);
    assert.doesNotMatch(apeBody, /有损 →/);
    pass('APE 上传后可转换且不显示有损警告');
    await screenshot('ui-ape.png');

    await removeReady('APE');
    await setFiles(['video-aac.mp4']);
    await waitFor(
      `document.querySelector('[data-tab="video"]')?.dataset.count === '1'`,
      '视频上传',
    );
    await click('[data-tab="video"]');
    await waitFor(
      `document.querySelector('[data-tab="video"][aria-selected="true"]') !== null`,
      '视频 Tab',
    );
    await click('[data-operation-id="audio.extract"]');
    await waitFor(`document.querySelector('#param-mode') !== null`, '音轨提取模式');
    assert.equal(await evaluate(`document.querySelector('#param-mode')?.value`), 'copy');
    await setSelect('#param-mode', 'convert');
    await setSelect('#param-format', 'mp3');
    await waitFor(
      `document.body.innerText.includes('有损 → 有损')`,
      '音轨提取转换警告',
    );
    pass('视频音轨提取支持 copy/convert 且显示警告');

    assert.deepEqual(exceptions, []);
    pass('浏览器无 JS 异常');

    console.log(`\n${checks.length}/${checks.length} UI checks passed`);
  } finally {
    try {
      ws?.close();
    } catch {
      // ignore
    }
    edge.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
