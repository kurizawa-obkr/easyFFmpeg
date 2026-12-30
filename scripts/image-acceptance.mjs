/**
 * 图片分类端到端验收（14 条）。
 *
 * 前置条件：
 *   - `npm run build` 已成功；
 *   - `node scripts/make-fixtures.mjs` 已生成 .test-artifacts 下的图片；
 *   - 6767 主服务不需要启动（本脚本在 8790 启动独立测试服务）。
 *
 * 运行：node scripts/image-acceptance.mjs
 * 可用 IMAGE_TEST_PORT 覆盖 8790。
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  access,
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FFMPEG, FFPROBE, FIXTURES, OUTPUTS, ROOT } from './runtime.mjs';

const PORT = Number(process.env.IMAGE_TEST_PORT ?? 8790);
const BASE = process.env.API_BASE ?? `http://127.0.0.1:${PORT}`;
const SERVER_ENTRY = path.join(ROOT, 'server', 'dist', 'server.js');
const SERVER_SRC = path.join(ROOT, 'server', 'src');
const TEMP_OPERATION_SRC = path.join(SERVER_SRC, 'operations', 'image.rotate.ts');
const TEMP_OPERATION_DIST = path.join(
  ROOT,
  'server',
  'dist',
  'operations',
  'image.rotate.js',
);
const ROTATE_TEMPLATE = path.join(ROOT, 'scripts', 'fixtures', 'image.rotate.ts');
const EXE = process.platform === 'win32' ? '.exe' : '';
const WAIFU2X_BIN = path.join(
  ROOT,
  'server',
  'bin',
  `${process.platform}-${process.arch}`,
  `waifu2x-ncnn-vulkan${EXE}`,
);
const WAIFU2X_DISABLED = `${WAIFU2X_BIN}.disabled`;
const CLIENT_FILES = ['App.tsx', 'api.ts', 'types.ts'];

const results = [];
let serverProcess = null;
let serverLog = '';
let waifu2xRenamed = false;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runProcess(bin, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: options.cwd ?? ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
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

function imageStream(probed) {
  const stream = (probed.streams ?? []).find((item) => item.codec_type === 'video');
  assert.ok(stream, '输出中没有图片流');
  return stream;
}

async function decodeCheck(file) {
  const { code, stderr } = await runProcess(FFMPEG, [
    '-v', 'error',
    '-i', file,
    '-frames:v', '1',
    '-f', 'null',
    '-',
  ]);
  assert.equal(code, 0, `输出无法解码：${stderr}`);
}

async function hashFile(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

async function clientHashes() {
  const result = {};
  for (const name of CLIENT_FILES) {
    result[name] = await hashFile(path.join(ROOT, 'client', 'src', name));
  }
  return result;
}

async function waitHealth(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/api/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) return await response.json();
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }
  throw new Error(
    `等待测试服务启动超时：${lastError instanceof Error ? lastError.message : lastError}\n${serverLog}`,
  );
}

async function startServer() {
  assert.equal(serverProcess, null, '测试服务已在运行');
  serverLog = '';
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    windowsHide: true,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      NO_OPEN: '1',
      // 验收服务的启动/重启不写入、也不清空正式 server/tmp。
      EASYFFMPEG_TMP_DIR: path.join(FIXTURES, 'tmp'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProcess = child;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    serverLog += chunk;
  });
  child.stderr.on('data', (chunk) => {
    serverLog += chunk;
  });
  child.once('exit', (code) => {
    if (serverProcess === child) serverProcess = null;
    serverLog += `\n[test-server] exit ${code}\n`;
  });
  return waitHealth();
}

async function stopServer() {
  const child = serverProcess;
  if (!child) return;
  serverProcess = null;

  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    child.once('exit', finish);
    child.kill();
    setTimeout(finish, 5000);
  });

  // 等端口真正释放，避免下一次 startServer 撞上旧监听。
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(200) });
      await sleep(100);
    } catch {
      return;
    }
  }
  throw new Error('停止测试服务超时');
}

async function restartServer() {
  await stopServer();
  await sleep(250);
  return startServer();
}

async function upload(name) {
  const buffer = await readFile(path.join(FIXTURES, name));
  const form = new FormData();
  form.append('file', new Blob([buffer]), name);
  const response = await fetch(`${BASE}/api/upload`, { method: 'POST', body: form });
  const data = await response.json();
  if (!response.ok) throw new Error(`上传失败 ${response.status}: ${JSON.stringify(data)}`);
  return data;
}

async function operations(fileId) {
  const response = await fetch(
    `${BASE}/api/operations?fileId=${encodeURIComponent(fileId)}`,
  );
  const data = await response.json();
  if (!response.ok) throw new Error(`获取操作失败 ${response.status}: ${JSON.stringify(data)}`);
  return data;
}

async function startRun(fileId, operationId, params) {
  const response = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileId,
      operationId,
      params,
      outputNameTemplate: '%filename%',
    }),
  });
  const data = await response.json();
  return { status: response.status, data };
}

async function expect400(fileId, operationId, params) {
  const { status, data } = await startRun(fileId, operationId, params);
  assert.equal(status, 400, `期望 400，实际 ${status}: ${JSON.stringify(data)}`);
  assert.equal(typeof data.error, 'string');
  assert.ok(data.error.length > 0);
  return data.error;
}

async function waitJob(jobId, timeoutMs = 180_000) {
  const started = Date.now();
  let first = null;
  let last = null;

  while (Date.now() - started < timeoutMs) {
    const response = await fetch(`${BASE}/api/jobs/${encodeURIComponent(jobId)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(`查询作业失败 ${response.status}: ${JSON.stringify(data)}`);
    if (!first) first = data;
    last = data;
    if (data.status === 'error') throw new Error(`作业失败：${data.error}`);
    if (data.status === 'done') return { first, final: data };
    await sleep(200);
  }
  throw new Error(`等待作业超时；最后状态：${JSON.stringify(last)}`);
}

async function runAndDownload(fileId, operationId, params, outputName) {
  const { status, data } = await startRun(fileId, operationId, params);
  assert.equal(status, 200, `提交失败 ${status}: ${JSON.stringify(data)}`);
  assert.equal(typeof data.jobId, 'string');

  const job = await waitJob(data.jobId);
  const response = await fetch(`${BASE}/api/jobs/${data.jobId}/download`);
  assert.equal(response.status, 200, `下载失败：HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const outputPath = path.join(OUTPUTS, outputName);
  await writeFile(outputPath, buffer);

  return {
    job,
    outputPath,
    size: buffer.length,
    jobId: data.jobId,
    outputName: job.final.outputName,
  };
}

async function buildServer() {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  const { code, stdout, stderr } = await runProcess(process.execPath, [
    tsc,
    '-p',
    path.join(ROOT, 'server', 'tsconfig.json'),
  ]);
  if (code !== 0) throw new Error(`server 构建失败：${stdout}\n${stderr}`);
}

async function runTest(number, title, fn) {
  process.stdout.write(`\n[${number}/14] ${title}\n`);
  try {
    const detail = await fn();
    results.push({ number, title, status: 'PASS', detail });
    console.log('  PASS');
    if (detail) console.log('  ' + JSON.stringify(detail));
  } catch (error) {
    results.push({
      number,
      title,
      status: 'FAIL',
      detail: error instanceof Error ? error.stack ?? error.message : String(error),
    });
    console.log('  FAIL:', error instanceof Error ? error.message : error);
  }
}

async function ensureFixtures() {
  const required = [
    'image-photo.png',
    'image-photo.jpg',
    'image-alpha.png',
    'image-upscale.png',
    'source.mp3',
    'video-aac.mp4',
  ];
  for (const name of required) {
    await access(path.join(FIXTURES, name)).catch(() => {
      throw new Error(`缺少测试文件 ${name}，请先运行 node scripts/make-fixtures.mjs`);
    });
  }
}

async function main() {
  await ensureFixtures();
  await mkdir(OUTPUTS, { recursive: true });

  // 若上次验收异常中断在“二进制已改名”状态，先恢复，避免误删唯一的二进制。
  const binExists = await access(WAIFU2X_BIN).then(() => true).catch(() => false);
  const disabledExists = await access(WAIFU2X_DISABLED)
    .then(() => true)
    .catch(() => false);
  if (!binExists && disabledExists) {
    await rename(WAIFU2X_DISABLED, WAIFU2X_BIN);
  } else {
    await rm(WAIFU2X_DISABLED, { force: true });
  }

  const hashesBefore = await clientHashes();

  const health = await startServer();
  console.log(`测试服务 ${BASE} → ok；操作：${health.operations.join(', ')}`);
  assert.equal(
    health.waifu2x?.available,
    true,
    `waifu2x 不可用：${health.waifu2x?.reason ?? '未知原因'}`,
  );

  await runTest(1, 'PNG → JPEG（quality 90，有损体积下降）', async () => {
    const up = await upload('image-photo.png');
    assert.equal(up.media.kind, 'image');
    assert.equal(up.media.audio, undefined);
    assert.equal(up.media.image?.formatName, 'png');
    assert.equal(up.media.image?.hasAlpha, false);

    const ops = await operations(up.fileId);
    const convert = ops.find((op) => op.id === 'image.convert');
    assert.ok(convert, '缺少 image.convert');
    assert.equal(convert.category, 'image');
    const format = convert.params.find((param) => param.key === 'format');
    assert.equal(format.default, 'jpeg', 'PNG 源默认目标应为 JPEG');

    const run = await runAndDownload(
      up.fileId,
      'image.convert',
      { format: 'jpeg', quality: 90, keepAlpha: true, resize: '' },
      'image-convert.jpg',
    );
    assert.ok(run.outputName.endsWith('.jpg'), `输出扩展名错误：${run.outputName}`);
    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.codec_name, 'mjpeg');
    assert.ok(run.size < up.size * 0.8, `JPEG（${run.size}B）应显著小于源 PNG（${up.size}B）`);
    await decodeCheck(run.outputPath);

    return {
      sourceBytes: up.size,
      outputBytes: run.size,
      ratio: Number((run.size / up.size).toFixed(3)),
      codec: stream.codec_name,
      size: `${stream.width}x${stream.height}`,
      outputName: run.outputName,
    };
  });

  await runTest(2, 'JPEG → WebP（quality 85）', async () => {
    const up = await upload('image-photo.jpg');
    assert.equal(up.media.image?.formatName, 'jpeg');
    const run = await runAndDownload(
      up.fileId,
      'image.convert',
      { format: 'webp', quality: 85, keepAlpha: true, resize: '' },
      'image-convert.webp',
    );
    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.codec_name, 'webp');
    assert.equal(probed.format?.format_name, 'webp_pipe');
    assert.ok(run.outputName.endsWith('.webp'));
    await decodeCheck(run.outputPath);
    return {
      codec: stream.codec_name,
      format: probed.format?.format_name,
      size: `${stream.width}x${stream.height}`,
      bytes: run.size,
    };
  });

  await runTest(3, 'PNG（含 Alpha）→ PNG 且保留透明通道', async () => {
    const up = await upload('image-alpha.png');
    assert.equal(up.media.image?.hasAlpha, true, '探测阶段应识别 Alpha');
    const run = await runAndDownload(
      up.fileId,
      'image.convert',
      { format: 'png', quality: 85, keepAlpha: true, resize: '' },
      'image-alpha-kept.png',
    );
    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.codec_name, 'png');
    assert.match(String(stream.pix_fmt), /a/i, `Alpha 丢失，pix_fmt=${stream.pix_fmt}`);
    await decodeCheck(run.outputPath);
    return {
      pixFmt: stream.pix_fmt,
      size: `${stream.width}x${stream.height}`,
      bytes: run.size,
    };
  });

  await runTest(4, 'PNG → BMP', async () => {
    const up = await upload('image-photo.png');
    const run = await runAndDownload(
      up.fileId,
      'image.convert',
      { format: 'bmp', quality: 85, keepAlpha: true, resize: '' },
      'image-convert.bmp',
    );
    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.codec_name, 'bmp');
    assert.equal(probed.format?.format_name, 'bmp_pipe');
    await decodeCheck(run.outputPath);
    return {
      codec: stream.codec_name,
      format: probed.format?.format_name,
      bytes: run.size,
      outputName: run.outputName,
    };
  });

  await runTest(5, 'waifu2x 2× 放大：512×512 → 1024×1024', async () => {
    const up = await upload('image-upscale.png');
    assert.equal(up.media.image?.width, 512);
    const ops = await operations(up.fileId);
    const upscale = ops.find((op) => op.id === 'image.upscale');
    assert.ok(upscale, '缺少 image.upscale');
    assert.notEqual(upscale.unavailable, true, 'waifu2x 应可用');
    assert.equal(upscale.category, 'image');

    const run = await runAndDownload(
      up.fileId,
      'image.upscale',
      {
        scale: '2',
        noise: '-1',
        model: 'models-cunet',
        outputFormat: 'png',
        tta: false,
        cpuFallback: false,
      },
      'image-upscale-2x.png',
    );
    assert.equal(run.job.first.indeterminate, true, 'waifu2x 应使用不确定进度');
    assert.equal(typeof run.job.first.runningMessage, 'string');
    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.codec_name, 'png');
    assert.equal(stream.width, 1024);
    assert.equal(stream.height, 1024);
    await decodeCheck(run.outputPath);
    return {
      input: '512x512',
      output: `${stream.width}x${stream.height}`,
      bytes: run.size,
      indeterminate: run.job.first.indeterminate,
      runningMessage: run.job.first.runningMessage,
    };
  });

  const upscalePngSize = results.find((item) => item.number === 5)?.detail?.bytes ?? 0;

  await runTest(6, 'waifu2x scale=1 + noise=2：只降噪、尺寸不变', async () => {
    const up = await upload('image-upscale.png');
    const run = await runAndDownload(
      up.fileId,
      'image.upscale',
      {
        scale: '1',
        noise: '2',
        model: 'models-cunet',
        outputFormat: 'png',
        tta: false,
        cpuFallback: false,
      },
      'image-upscale-denoise.png',
    );
    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.width, 512);
    assert.equal(stream.height, 512);
    await decodeCheck(run.outputPath);
    return {
      scale: 1,
      noise: 2,
      size: `${stream.width}x${stream.height}`,
      bytes: run.size,
    };
  });

  await runTest(7, 'waifu2x 输出 WebP：扩展名/编码均为 webp，且体积更小', async () => {
    const up = await upload('image-upscale.png');
    const run = await runAndDownload(
      up.fileId,
      'image.upscale',
      {
        scale: '2',
        noise: '-1',
        model: 'models-cunet',
        outputFormat: 'webp',
        tta: false,
        cpuFallback: false,
      },
      'image-upscale-2x.webp',
    );
    assert.ok(run.outputName.endsWith('.webp'), `输出扩展名错误：${run.outputName}`);
    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.codec_name, 'webp');
    assert.equal(probed.format?.format_name, 'webp_pipe');
    assert.equal(stream.width, 1024);
    assert.equal(stream.height, 1024);
    assert.ok(
      upscalePngSize > 0 && run.size < upscalePngSize,
      `WebP（${run.size}B）应小于同内容 PNG（${upscalePngSize}B）`,
    );
    await decodeCheck(run.outputPath);
    return {
      codec: stream.codec_name,
      format: probed.format?.format_name,
      webpBytes: run.size,
      pngBytes: upscalePngSize,
      outputName: run.outputName,
    };
  });

  await runTest(11, 'waifu2x 自定义尺寸：只填宽度时等比缩放', async () => {
    const up = await upload('image-upscale.png');
    const ops = await operations(up.fileId);
    const upscale = ops.find((op) => op.id === 'image.upscale');
    assert.ok(upscale, '缺少 image.upscale');

    const scaleParam = upscale.params.find((param) => param.key === 'scale');
    assert.ok(scaleParam);
    assert.ok(
      scaleParam.options.some((option) => option.value === 'custom'),
      '放大倍数缺少 custom 选项',
    );
    const widthParam = upscale.params.find((param) => param.key === 'customWidth');
    assert.ok(widthParam);
    assert.deepEqual(widthParam.showIf, [{ key: 'scale', equals: 'custom' }]);

    const run = await runAndDownload(
      up.fileId,
      'image.upscale',
      {
        scale: 'custom',
        customWidth: '700',
        customHeight: '',
        noise: '-1',
        model: 'models-cunet',
        outputFormat: 'png',
        tta: false,
        cpuFallback: false,
      },
      'image-upscale-custom-width.png',
    );

    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.codec_name, 'png');
    assert.equal(stream.width, 700);
    assert.equal(stream.height, 700);
    await decodeCheck(run.outputPath);
    return {
      requested: '700x(auto)',
      output: `${stream.width}x${stream.height}`,
      bytes: run.size,
    };
  });

  await runTest(12, 'waifu2x 自定义尺寸：宽高都填时不等比缩放', async () => {
    const up = await upload('image-upscale.png');
    const run = await runAndDownload(
      up.fileId,
      'image.upscale',
      {
        scale: 'custom',
        customWidth: '700',
        customHeight: '400',
        noise: '-1',
        model: 'models-cunet',
        outputFormat: 'png',
        tta: false,
        cpuFallback: false,
      },
      'image-upscale-custom-both.png',
    );

    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.codec_name, 'png');
    assert.equal(stream.width, 700);
    assert.equal(stream.height, 400);
    await decodeCheck(run.outputPath);
    return {
      requested: '700x400',
      output: `${stream.width}x${stream.height}`,
      bytes: run.size,
    };
  });

  await runTest(13, 'waifu2x 输出 JPEG：质量默认 99，质量影响文件体积', async () => {
    const up = await upload('image-upscale.png');
    const ops = await operations(up.fileId);
    const upscale = ops.find((op) => op.id === 'image.upscale');
    assert.ok(upscale);
    const quality = upscale.params.find((param) => param.key === 'quality');
    assert.ok(quality, '缺少 JPEG 质量参数');
    assert.equal(quality.type, 'number');
    assert.equal(quality.default, 99);
    assert.equal(quality.min, 1);
    assert.equal(quality.max, 100);
    assert.deepEqual(quality.showIf, [{ key: 'outputFormat', equals: 'jpg' }]);

    // 不显式传 quality，验证服务端默认值 99 生效。
    const high = await runAndDownload(
      up.fileId,
      'image.upscale',
      {
        scale: '2',
        noise: '-1',
        model: 'models-cunet',
        outputFormat: 'jpg',
        tta: false,
        cpuFallback: false,
      },
      'image-upscale-q99.jpg',
    );
    assert.ok(high.outputName.endsWith('.jpg'), `输出扩展名错误：${high.outputName}`);
    const highProbe = await probe(high.outputPath);
    const highStream = imageStream(highProbe);
    assert.equal(highStream.codec_name, 'mjpeg');
    assert.equal(highStream.width, 1024);
    assert.equal(highStream.height, 1024);
    await decodeCheck(high.outputPath);

    const upLow = await upload('image-upscale.png');
    const low = await runAndDownload(
      upLow.fileId,
      'image.upscale',
      {
        scale: '2',
        noise: '-1',
        model: 'models-cunet',
        outputFormat: 'jpg',
        quality: 10,
        tta: false,
        cpuFallback: false,
      },
      'image-upscale-q10.jpg',
    );
    const lowProbe = await probe(low.outputPath);
    const lowStream = imageStream(lowProbe);
    assert.equal(lowStream.codec_name, 'mjpeg');
    assert.ok(
      high.size > low.size,
      `quality 99（${high.size}B）应大于 quality 10（${low.size}B）`,
    );
    await decodeCheck(low.outputPath);

    return {
      defaultQuality: quality.default,
      codec: highStream.codec_name,
      quality99Bytes: high.size,
      quality10Bytes: low.size,
      outputName: high.outputName,
    };
  });

  await runTest(14, 'waifu2x 自定义尺寸小于源图：1× + 缩放到目标尺寸', async () => {
    const up = await upload('image-photo.png');
    assert.equal(up.media.image.width, 1024);
    assert.equal(up.media.image.height, 768);
    const ops = await operations(up.fileId);
    const upscale = ops.find((op) => op.id === 'image.upscale');
    assert.ok(upscale, '缺少 image.upscale');

    const params = {
      scale: 'custom',
      customWidth: '400',
      customHeight: '300',
      noise: '0',
      model: 'models-cunet',
      outputFormat: 'png',
      tta: false,
      cpuFallback: false,
    };
    const ctx = { input: up.media };
    const module = await import(
      pathToFileURL(path.join(ROOT, 'server', 'dist', 'operations', 'image.upscale.js')).href
    );
    const operation = module.default;
    const args = operation.buildArgs('in.png', 'out.png', params, ctx);
    assert.equal(args[args.indexOf('-s') + 1], '1', '小尺寸目标应使用 1×');
    assert.equal(operation.postProcess.needed(params), true);
    const postArgs = operation.postProcess.buildArgs('mid.png', 'out.png', params, ctx);
    assert.ok(postArgs.includes('scale=400:300'), `后处理未缩放到目标尺寸：${postArgs.join(' ')}`);

    const run = await runAndDownload(
      up.fileId,
      'image.upscale',
      params,
      'image-upscale-custom-downscale.png',
    );
    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.codec_name, 'png');
    assert.equal(stream.width, 400);
    assert.equal(stream.height, 300);
    await decodeCheck(run.outputPath);

    return {
      source: '1024x768',
      requested: '400x300',
      aiScale: '1',
      output: `${stream.width}x${stream.height}`,
      bytes: run.size,
    };
  });

  await runTest(10, '非法参数 400 + argv 数组/无 shell 审计', async () => {
    const up = await upload('image-photo.png');
    const resizeError = await expect400(up.fileId, 'image.convert', {
      format: 'jpeg',
      quality: 90,
      resize: '1920xabc',
    });
    assert.match(resizeError, /缩放尺寸格式错误/);

    const shellLikeError = await expect400(up.fileId, 'image.convert', {
      format: 'jpeg',
      quality: 90,
      resize: '1920x;echo PWNED',
    });
    assert.match(shellLikeError, /缩放尺寸格式错误/);

    const up2 = await upload('image-upscale.png');
    const scaleError = await expect400(up2.fileId, 'image.upscale', {
      scale: '3',
      noise: '1',
      model: 'models-cunet',
      outputFormat: 'png',
    });
    assert.match(scaleError, /不受支持|可选值/);

    const emptyCustomError = await expect400(up2.fileId, 'image.upscale', {
      scale: 'custom',
      customWidth: '',
      customHeight: '',
      noise: '1',
      model: 'models-cunet',
      outputFormat: 'png',
    });
    assert.match(emptyCustomError, /至少填写宽度或高度/);

    const badWidthError = await expect400(up2.fileId, 'image.upscale', {
      scale: 'custom',
      customWidth: '700;calc',
      customHeight: '',
      noise: '1',
      model: 'models-cunet',
      outputFormat: 'png',
    });
    assert.match(badWidthError, /宽度必须是正整数/);

    const tooLargeError = await expect400(up2.fileId, 'image.upscale', {
      scale: 'custom',
      customWidth: '20000',
      customHeight: '',
      noise: '1',
      model: 'models-cunet',
      outputFormat: 'png',
    });
    assert.match(tooLargeError, /32× 上限/);

    const runnerSource = await readFile(
      path.join(ROOT, 'server', 'src', 'runner.ts'),
      'utf8',
    );
    assert.match(runnerSource, /spawn\(binary, args, \{ windowsHide: true \}\)/);
    assert.doesNotMatch(runnerSource, /shell:\s*true/);
    assert.doesNotMatch(runnerSource, /\bexec\s*\(/);

    return {
      resizeError,
      shellLikeError,
      scaleError,
      emptyCustomError,
      badWidthError,
      tooLargeError,
      spawn: 'spawn(binary, args, { shell: false default })',
    };
  });

  await runTest(9, '扩展性回归：临时 image.rotate 自动出现，前端 0 改动', async () => {
    const hashesBeforeExtension = await clientHashes();
    assert.deepEqual(hashesBeforeExtension, hashesBefore);

    await copyFile(ROTATE_TEMPLATE, TEMP_OPERATION_SRC);
    await stopServer();
    await buildServer();
    await startServer();

    const up = await upload('image-photo.png');
    const ops = await operations(up.fileId);
    const rotate = ops.find((op) => op.id === 'image.rotate');
    assert.ok(rotate, 'image.rotate 未被自动注册');
    assert.equal(rotate.category, 'image');
    assert.notEqual(rotate.unavailable, true);

    const run = await runAndDownload(
      up.fileId,
      'image.rotate',
      { angle: '90' },
      'image-rotate.png',
    );
    const probed = await probe(run.outputPath);
    const stream = imageStream(probed);
    assert.equal(stream.width, 768);
    assert.equal(stream.height, 1024);

    const hashesAfterExtension = await clientHashes();
    assert.deepEqual(
      hashesAfterExtension,
      hashesBeforeExtension,
      '前端源文件在扩展前后发生了变化',
    );
    assert.deepEqual(
      hashesAfterExtension,
      hashesBefore,
      '前端源文件与验收开始时不一致',
    );

    return {
      operation: rotate.id,
      category: rotate.category,
      output: `${stream.width}x${stream.height}`,
      clientHashes: hashesAfterExtension,
      frontendChanges: 0,
    };
  });

  await runTest(8, '二进制缺失降级：image.upscale unavailable，不影响音频/图片转换', async () => {
    assert.ok(
      await access(WAIFU2X_BIN).then(() => true).catch(() => false),
      `未找到内置 waifu2x：${WAIFU2X_BIN}`,
    );

    await stopServer();
    await rename(WAIFU2X_BIN, WAIFU2X_DISABLED);
    waifu2xRenamed = true;

    const disabledHealth = await startServer();
    assert.equal(disabledHealth.waifu2x?.available, false);
    assert.match(String(disabledHealth.waifu2x?.reason), /waifu2x/);

    const imageUp = await upload('image-photo.png');
    const imageOps = await operations(imageUp.fileId);
    const imageUpscale = imageOps.find((op) => op.id === 'image.upscale');
    assert.ok(imageUpscale, '二进制缺失时不应删除操作卡片');
    assert.equal(imageUpscale.unavailable, true);
    assert.match(String(imageUpscale.unavailableReason), /waifu2x/);
    const imageConvert = imageOps.find((op) => op.id === 'image.convert');
    assert.ok(imageConvert);
    assert.notEqual(imageConvert.unavailable, true);

    const videoUp = await upload('video-aac.mp4');
    const audioOps = await operations(videoUp.fileId);
    for (const id of ['audio.convert', 'audio.extract']) {
      const op = audioOps.find((item) => item.id === id);
      assert.ok(op, `缺少 ${id}`);
      assert.notEqual(op.unavailable, true);
    }

    await rename(WAIFU2X_DISABLED, WAIFU2X_BIN);
    waifu2xRenamed = false;

    const restoredHealth = await restartServer();
    assert.equal(restoredHealth.waifu2x?.available, true);

    return {
      waifu2xAvailable: disabledHealth.waifu2x.available,
      reason: imageUpscale.unavailableReason,
      imageConvertAvailable: imageConvert.unavailable !== true,
      audioOperations: ['audio.convert', 'audio.extract'],
      restored: restoredHealth.waifu2x.available,
    };
  });
}

let fatalError = null;
try {
  await main();
} catch (error) {
  fatalError = error;
  console.error('\n验收初始化/清理失败:', error);
} finally {
  await stopServer().catch((error) => console.error('停止测试服务失败:', error));

  if (waifu2xRenamed) {
    await rename(WAIFU2X_DISABLED, WAIFU2X_BIN).catch((error) =>
      console.error('恢复 waifu2x 失败:', error),
    );
  }

  await rm(TEMP_OPERATION_SRC, { force: true });
  await rm(TEMP_OPERATION_DIST, { force: true });
  await rm(`${TEMP_OPERATION_DIST}.map`, { force: true });
}

const passed = results.filter((item) => item.status === 'PASS').length;
console.log('\n================ 图片验收汇总 ================');
for (const item of results) {
  console.log(
    `#${String(item.number).padStart(2)} ${item.status}  ${item.title}${
      item.status === 'FAIL' ? `\n     ${item.detail.split('\n')[0]}` : ''
    }`,
  );
}
console.log(`\n${passed}/${results.length} checks passed`);
if (fatalError) {
  console.error(fatalError);
  process.exitCode = 1;
} else if (results.some((item) => item.status === 'FAIL') || results.length !== 14) {
  process.exitCode = 1;
}
