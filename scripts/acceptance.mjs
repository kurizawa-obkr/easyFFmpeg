/**
 * 端到端验收脚本（覆盖验收 1–7、9；验收 8 由 extension-acceptance.mjs 完成）。
 *
 * 前置条件：
 *   - 后端运行在 http://127.0.0.1:6767；
 *   - .test-artifacts 下已有测试媒体；
 *   - 可通过 FFPROBE_BIN / FFMPEG_BIN 指定二进制。
 *
 * 运行： node scripts/acceptance.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FFMPEG, FFPROBE, FIXTURES, OUTPUTS, ROOT } from './runtime.mjs';

const BASE = process.env.API_BASE ?? 'http://127.0.0.1:6767';

const results = [];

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

async function decodeCheck(file) {
  const { code, stderr } = await runProcess(FFMPEG, [
    '-v', 'error',
    '-i', file,
    '-map', '0:a:0',
    '-f', 'null',
    '-',
  ]);
  assert.equal(code, 0, `输出无法解码：${stderr}`);
}

function lowerCaseTags(probed) {
  const tags = probed.format?.tags ?? {};
  return Object.fromEntries(
    Object.entries(tags).map(([key, value]) => [key.toLowerCase(), String(value)]),
  );
}

const EXPECTED_USER_TAGS = {
  title: 'Track Title',
  artist: 'Track Artist',
  album_artist: 'Album Artist',
  album: 'Test Album',
  date: '2026',
  track: '3/12',
  genre: 'Test Genre',
  comment: 'Hello Comment',
};

function assertUserTags(tags) {
  for (const [key, expected] of Object.entries(EXPECTED_USER_TAGS)) {
    assert.equal(tags[key], expected, `标签 ${key} 发生变化`);
  }
}

function attachedPicture(probed) {
  return (probed.streams ?? []).find(
    (stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic === 1,
  );
}

async function hashFile(file) {
  const buffer = await readFile(file);
  return createHash('sha256').update(buffer).digest('hex');
}

async function extractCover(file, output) {
  const { code, stderr } = await runProcess(FFMPEG, [
    '-v', 'error',
    '-y',
    '-i', file,
    '-map', '0:v:0',
    '-frames:v', '1',
    '-c', 'copy',
    output,
  ]);
  assert.equal(code, 0, `封面提取失败：${stderr}`);
  return hashFile(output);
}

/** 读取 MP3 包大小，用于证明输出是 VBR 而不是固定码率。 */
async function packetSizes(file) {
  const { code, stdout, stderr } = await runProcess(FFPROBE, [
    '-v', 'error',
    '-select_streams', 'a:0',
    '-show_entries', 'packet=size',
    '-of', 'csv=p=0',
    file,
  ]);
  if (code !== 0) throw new Error(`读取 packet 失败：${stderr}`);
  return stdout
    .split(/\r?\n/)
    .map((line) => Number(line.trim()))
    .filter((size) => Number.isFinite(size) && size > 0);
}

function audioStream(probed) {
  const stream = (probed.streams ?? []).find((item) => item.codec_type === 'audio');
  assert.ok(stream, '输出中没有音频流');
  return stream;
}

function summary(probed) {
  const audio = audioStream(probed);
  return {
    format: probed.format?.format_name,
    duration: Number(probed.format?.duration),
    sizeBytes: Number(probed.format?.size),
    audio: {
      codec: audio.codec_name,
      sampleRate: Number(audio.sample_rate),
      channels: audio.channels,
      bitRate: audio.bit_rate ? Number(audio.bit_rate) : null,
      bitDepth: audio.bits_per_raw_sample ? Number(audio.bits_per_raw_sample) : null,
    },
    videoStreams: (probed.streams ?? []).filter((item) => item.codec_type === 'video').length,
  };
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
  const response = await fetch(`${BASE}/api/operations?fileId=${encodeURIComponent(fileId)}`);
  const data = await response.json();
  if (!response.ok) throw new Error(`获取操作失败 ${response.status}: ${JSON.stringify(data)}`);
  return data;
}

async function startRun(fileId, operationId, params, outputNameTemplate) {
  const response = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileId, operationId, params, outputNameTemplate }),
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

async function waitJob(jobId, timeoutMs = 60_000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    const response = await fetch(`${BASE}/api/jobs/${encodeURIComponent(jobId)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(`查询作业失败 ${response.status}: ${JSON.stringify(data)}`);
    last = data;
    if (data.status === 'error') throw new Error(`作业失败：${data.error}`);
    if (data.status === 'done') return data;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`等待作业超时；最后状态：${JSON.stringify(last)}`);
}

async function runAndDownload(
  fileId,
  operationId,
  params,
  outputName,
  outputNameTemplate,
) {
  const { status, data } = await startRun(
    fileId,
    operationId,
    params,
    outputNameTemplate,
  );
  assert.equal(status, 200, `提交失败 ${status}: ${JSON.stringify(data)}`);
  assert.equal(typeof data.jobId, 'string');
  const job = await waitJob(data.jobId);

  const response = await fetch(`${BASE}/api/jobs/${data.jobId}/download`);
  assert.equal(response.status, 200, `下载失败：HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const outputPath = path.join(OUTPUTS, outputName);
  await writeFile(outputPath, buffer);
  return { job, outputPath, size: buffer.length, jobId: data.jobId };
}

async function runTest(number, title, fn) {
  process.stdout.write(`\n[${number}/9] ${title}\n`);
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

await mkdir(OUTPUTS, { recursive: true });

// 先确认静态 UI 已由 Express 托管。
const uiResponse = await fetch(`${BASE}/`);
const uiHtml = await uiResponse.text();
assert.equal(uiResponse.status, 200);
assert.ok(uiHtml.includes('easyFFmpeg'), 'Express 未托管前端构建产物');
console.log(`UI ${BASE}/ → HTTP ${uiResponse.status} (${uiHtml.length} bytes)`);

await runTest(1, 'mp3 → wav（24 bit / 48000Hz）', async () => {
  const up = await upload('source.mp3');
  const ops = await operations(up.fileId);
  const convert = ops.find((op) => op.id === 'audio.convert');
  assert.ok(convert, '缺少 audio.convert');
  const formatParam = convert.params.find((p) => p.key === 'format');
  assert.equal(formatParam.default, 'wav', 'mp3 源默认应转 wav');
  // 扩展名与编码不同时，标签统一为「编码 (扩展名)」。
  assert.deepEqual(
    formatParam.options.map((option) => option.label),
    ['MP3', 'PCM (WAV)', 'FLAC', 'AAC (M4A)', 'ALAC (M4A)'],
  );
  const bitDepthParam = convert.params.find((p) => p.key === 'bitDepth');
  assert.equal(bitDepthParam.label, '位深度');
  assert.equal(bitDepthParam.default, 'auto');
  assert.deepEqual(
    bitDepthParam.options.map((option) => option.value),
    ['auto', '16', '24', '32f'],
  );

  const run = await runAndDownload(
    up.fileId,
    'audio.convert',
    { format: 'wav', sampleRate: '48000', bitDepth: '24' },
    '01-mp3-to-wav.wav',
  );
  const probed = await probe(run.outputPath);
  const info = summary(probed);
  assert.equal(info.audio.codec, 'pcm_s24le');
  assert.equal(info.audio.sampleRate, 48000);
  assert.equal(info.audio.channels, 2);
  assert.equal(info.audio.bitDepth, 24);
  assert.ok(info.duration > 3.8 && info.duration < 4.3);
  await decodeCheck(run.outputPath);
  return { ...info, output: run.job.outputName, jobId: run.jobId, decode: 'ok' };
});

await runTest(2, 'wav → mp3（VBR quality 2）', async () => {
  const up = await upload('source.wav');
  const run = await runAndDownload(
    up.fileId,
    'audio.convert',
    { format: 'mp3', mp3Mode: 'vbr', mp3Quality: 2 },
    '02-wav-to-mp3-vbr.mp3',
  );
  const probed = await probe(run.outputPath);
  const info = summary(probed);
  assert.equal(info.audio.codec, 'mp3');
  const sizes = await packetSizes(run.outputPath);
  const distinctSizes = new Set(sizes);
  assert.ok(distinctSizes.size >= 3, 'VBR 输出应出现多种 MP3 帧大小');
  assert.ok(sizes.length > 20);
  await decodeCheck(run.outputPath);
  return {
    ...info,
    output: run.job.outputName,
    encoder: 'libmp3lame（由 buildArgs 指定）',
    packetCount: sizes.length,
    distinctPacketSizes: distinctSizes.size,
    note: 'ffprobe 的 stream.bit_rate 是平均值/估算值；帧大小 130/156/182 等变化证明 VBR 生效',
  };
});

await runTest(3, 'm4a → mp3（CBR 320k）', async () => {
  const up = await upload('source.m4a');
  const run = await runAndDownload(
    up.fileId,
    'audio.convert',
    { format: 'mp3', mp3Mode: 'cbr', mp3Bitrate: '320k' },
    '03-m4a-to-mp3-cbr320.mp3',
  );
  const probed = await probe(run.outputPath);
  const info = summary(probed);
  assert.equal(info.audio.codec, 'mp3');
  assert.ok(
    Math.abs(info.audio.bitRate - 320000) / 320000 < 0.05,
    `期望 ≈320000，实际 ${info.audio.bitRate}`,
  );
  await decodeCheck(run.outputPath);
  return { ...info, output: run.job.outputName };
});

await runTest(4, 'mp3 → m4a（AAC 192k）', async () => {
  const up = await upload('source.mp3');
  const run = await runAndDownload(
    up.fileId,
    'audio.convert',
    { format: 'm4a', aacBitrate: '192k' },
    '04-mp3-to-m4a-aac192.m4a',
  );
  const probed = await probe(run.outputPath);
  const info = summary(probed);
  assert.equal(info.audio.codec, 'aac');
  assert.ok(
    Math.abs(info.audio.bitRate - 192000) / 192000 < 0.08,
    `期望 ≈192000，实际 ${info.audio.bitRate}`,
  );
  await decodeCheck(run.outputPath);
  return { ...info, output: run.job.outputName };
});

await runTest(5, 'mp4(AAC) → m4a 原样提取', async () => {
  const up = await upload('video-aac.mp4');
  const ops = await operations(up.fileId);
  const extract = ops.find((op) => op.id === 'audio.extract');
  assert.ok(extract, '缺少 audio.extract');
  const mode = extract.params.find((p) => p.key === 'mode');
  assert.equal(mode.default, 'copy');
  const container = extract.params.find((p) => p.key === 'container');
  assert.equal(container.default, 'm4a', 'AAC 的默认容器应为 m4a');
  assert.deepEqual(
    container.options.filter((o) => !o.disabled).map((o) => o.value),
    ['m4a', 'mp4', 'adts'],
  );

  const run = await runAndDownload(
    up.fileId,
    'audio.extract',
    { mode: 'copy', container: 'm4a' },
    '05-video-aac-extract.m4a',
  );
  const probed = await probe(run.outputPath);
  const info = summary(probed);
  const source = up.media.audio;

  assert.equal(info.audio.codec, source.codec);
  assert.equal(info.audio.sampleRate, source.sampleRate);
  assert.equal(info.audio.channels, source.channels);
  assert.equal(info.videoStreams, 0, '输出不应包含视频流');
  assert.ok(
    Math.abs(info.duration - up.media.durationSec) < 0.15,
    `时长不一致 ${info.duration} vs ${up.media.durationSec}`,
  );

  const expectedBytes = (source.bitrate * info.duration) / 8;
  const ratio = info.sizeBytes / expectedBytes;
  assert.ok(ratio > 0.85 && ratio < 1.15, `大小/码率×时长 比例异常：${ratio}`);
  await decodeCheck(run.outputPath);

  // 直接检查 buildArgs：copy 模式绝不能出现任何编码参数。
  const extractModule = await import(
    pathToFileURL(path.join(ROOT, 'server', 'dist', 'operations', 'audio.extract.js')).href
  );
  const copyArgs = extractModule.default.buildArgs(
    'in.mp4',
    'out.m4a',
    { mode: 'copy', container: 'm4a' },
    { input: { formatName: 'mp4', durationSec: 5, sizeBytes: 1, streams: [] } },
  );
  assert.equal(copyArgs[copyArgs.indexOf('-c:a') + 1], 'copy');
  for (const forbidden of ['-b:a', '-ar', '-ac', '-q:a']) {
    assert.ok(!copyArgs.includes(forbidden), `copy 模式不应出现 ${forbidden}`);
  }
  const convertArgs = extractModule.default.buildArgs(
    'in.mkv',
    'out.m4a',
    { mode: 'convert', format: 'm4a' },
    { input: { formatName: 'matroska', durationSec: 5, sizeBytes: 1, streams: [] } },
  );
  assert.deepEqual(convertArgs.slice(-9), [
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-progress',
    'pipe:1',
    '-nostats',
    '-y',
    'out.m4a',
  ]);

  return {
    source: {
      codec: source.codec,
      sampleRate: source.sampleRate,
      channels: source.channels,
      bitrate: source.bitrate,
      duration: up.media.durationSec,
    },
    output: info,
    expectedBytesByBitrate: Math.round(expectedBytes),
    sizeRatio: Number(ratio.toFixed(3)),
    copyArgs,
    outputName: run.job.outputName,
  };
});

await runTest(6, 'mkv(MP3) → mp3 原样提取', async () => {
  const up = await upload('video-mp3.mkv');
  const ops = await operations(up.fileId);
  const extract = ops.find((op) => op.id === 'audio.extract');
  const container = extract.params.find((p) => p.key === 'container');
  assert.equal(container.default, 'mp3', 'MP3 的默认容器应为 mp3');

  const run = await runAndDownload(
    up.fileId,
    'audio.extract',
    { mode: 'copy', container: 'mp3' },
    '06-video-mp3-extract.mp3',
  );
  const probed = await probe(run.outputPath);
  const info = summary(probed);
  const source = up.media.audio;

  assert.equal(info.audio.codec, 'mp3');
  assert.equal(info.audio.sampleRate, source.sampleRate);
  assert.equal(info.audio.channels, source.channels);
  assert.equal(info.videoStreams, 0);
  assert.ok(Math.abs(info.duration - up.media.durationSec) < 0.15);

  const expectedBytes = (source.bitrate * info.duration) / 8;
  const ratio = info.sizeBytes / expectedBytes;
  assert.ok(ratio > 0.85 && ratio < 1.15, `大小比例异常：${ratio}`);
  await decodeCheck(run.outputPath);
  return {
    source: { codec: source.codec, sampleRate: source.sampleRate, channels: source.channels, bitrate: source.bitrate },
    output: info,
    sizeRatio: Number(ratio.toFixed(3)),
    outputName: run.job.outputName,
  };
});

await runTest(7, '兼容性 copy 拦截 + convert 模式（说明 AC3 规格冲突）', async () => {
  // 规格的兼容表明确写 ac3/eac3 → ac3, mka，因此 AC3 在本实现中可原样提取；
  // 这与验收 7 的“AC3 应返回 400”字面要求冲突。此处同时验证两件事：
  // 7a. AC3 按中央兼容表原样提取成功；
  // 7b. 真正不在兼容表内的 wmav2 被 400 拦截，开启 fallback 后转码成功。
  const ac3 = await upload('video-ac3.mp4');
  const ac3Ops = await operations(ac3.fileId);
  const ac3Extract = ac3Ops.find((op) => op.id === 'audio.extract');
  const ac3Container = ac3Extract.params.find((p) => p.key === 'container');
  assert.deepEqual(
    ac3Container.options.map((o) => o.value),
    ['ac3', 'mka'],
    '按 formats.ts，AC3 应兼容 ac3/mka',
  );

  const ac3Run = await runAndDownload(
    ac3.fileId,
    'audio.extract',
    { mode: 'copy', container: 'ac3' },
    '07a-video-ac3-extract.ac3',
  );
  const ac3Info = summary(await probe(ac3Run.outputPath));
  assert.equal(ac3Info.audio.codec, 'ac3');
  await decodeCheck(ac3Run.outputPath);

  const up = await upload('video-unsupported.mkv');
  const ops = await operations(up.fileId);
  const extract = ops.find((op) => op.id === 'audio.extract');
  const container = extract.params.find((p) => p.key === 'container');
  assert.equal(container.options.length, 1);
  assert.equal(container.options[0].disabled, true);
  assert.match(container.options[0].hint ?? '', /无兼容容器/);

  const error = await expect400(up.fileId, 'audio.extract', {
    mode: 'copy',
    container: 'm4a',
  });
  assert.match(error, /没有可用的 stream copy 容器/);
  assert.match(error, /转换格式/);

  const fallbackRun = await runAndDownload(
    up.fileId,
    'audio.extract',
    { mode: 'convert', format: 'm4a' },
    '07b-video-unsupported-fallback.m4a',
  );
  const fallbackInfo = summary(await probe(fallbackRun.outputPath));
  assert.equal(fallbackInfo.audio.codec, 'aac');
  assert.equal(fallbackInfo.videoStreams, 0);
  assert.ok(Math.abs(fallbackInfo.duration - 3.0) < 0.15);
  await decodeCheck(fallbackRun.outputPath);

  return {
    specConflict:
      '兼容表包含 ac3/eac3 → ac3,mka，而验收 7 期望 AC3 返回 400；本实现忠实执行兼容表。',
    ac3Copy: { expected400: false, actual: 'success', output: ac3Info },
    unsupportedCodec: up.media.audio.codec,
    blockedError: error,
    fallback: fallbackInfo,
  };
});

console.log(
  '\n[8/9] 新增 audio.speed.ts 后自动出现 —— 由 scripts/extension-acceptance.mjs 在重启服务后单独验证；本脚本不纳入统计。',
);

await runTest(9, '非法参数 / shell 注入防护', async () => {
  const up = await upload('source.mp3');

  const badFormat = await expect400(up.fileId, 'audio.convert', { format: 'FLAC' });
  assert.match(badFormat, /不受支持/);
  assert.match(badFormat, /可选值/);

  const badQuality = await expect400(up.fileId, 'audio.convert', {
    format: 'mp3',
    mp3Mode: 'vbr',
    mp3Quality: 99,
  });
  assert.match(badQuality, /不能大于 9/);

  const injectedFormat = await expect400(up.fileId, 'audio.convert', {
    format: 'mp3; touch pwned',
  });
  assert.match(injectedFormat, /不受支持/);

  const injectedRate = await expect400(up.fileId, 'audio.convert', {
    format: 'wav',
    sampleRate: '48000; calc',
  });
  assert.match(injectedRate, /不受支持/);

  const unknownOperation = await expect400(up.fileId, 'audio.nope', {});
  assert.match(unknownOperation, /未知操作/);

  // 文件名本身含分号与空格：仍然能正常转换，证明 argv 不会被 shell 解释。
  const tricky = await upload('source; semi space.mp3');
  const run = await runAndDownload(
    tricky.fileId,
    'audio.convert',
    { format: 'wav', bitDepth: '16' },
    '09-tricky-name.wav',
  );
  await decodeCheck(run.outputPath);
  await assert.rejects(access(path.join(ROOT, 'pwned')), '不应生成 pwned 文件');

  // 作业结束后输入文件应被清理，fileId 不再可查询。
  const afterJob = await fetch(`${BASE}/api/operations?fileId=${tricky.fileId}`);
  assert.equal(afterJob.status, 404, '作业完成后输入文件记录应已清理');

  return {
    badFormat,
    badQuality,
    injectedFormat,
    injectedRate,
    unknownOperation,
    trickyFilenameJob: run.job.outputName,
    inputCleanup: 'HTTP 404（fileId 已随输入文件清理）',
    shell: 'spawn(FFMPEG_BIN, argv, { shell: false })；参数值不经过 cmd.exe/PowerShell',
  };
});

// 额外检查：无音频流文件应被 operation.validate 拦截。
await runTest('extra', '无音频流校验', async () => {
  const up = await upload('video-noaudio.mp4');
  assert.equal(up.media.audio, undefined);
  const error = await expect400(up.fileId, 'audio.convert', { format: 'wav' });
  assert.equal(error, '该文件不包含音频流');
  return { error };
});

// 额外检查：不支持的扩展名与探测失败都应 400，并删除临时文件。
await runTest('extra2', '上传类型与探测失败清理', async () => {
  const textForm = new FormData();
  textForm.append('file', new Blob([Buffer.from('hello')]), 'not-media.txt');
  const textResponse = await fetch(`${BASE}/api/upload`, { method: 'POST', body: textForm });
  const textBody = await textResponse.json();
  assert.equal(textResponse.status, 400);
  assert.match(textBody.error, /不支持的文件类型/);

  const fakeForm = new FormData();
  fakeForm.append('file', new Blob([Buffer.from('this is not media')]), 'fake.mp3');
  const fakeResponse = await fetch(`${BASE}/api/upload`, { method: 'POST', body: fakeForm });
  const fakeBody = await fakeResponse.json();
  assert.equal(fakeResponse.status, 400);
  assert.match(fakeBody.error, /无法识别该文件/);

  return { unsupportedExtension: textBody.error, probeFailure: fakeBody.error };
});

// 额外检查：新增的 ALAC 无损编码，输出仍为 .m4a。
await runTest('extra3', 'ALAC (M4A) 转换', async () => {
  const up = await upload('source.wav');
  const ops = await operations(up.fileId);
  const convert = ops.find((op) => op.id === 'audio.convert');
  assert.ok(convert);
  const formatParam = convert.params.find((p) => p.key === 'format');
  assert.ok(formatParam.options.some((option) => option.value === 'alac'));
  const bitDepthParam = convert.params.find((p) => p.key === 'bitDepth');
  assert.equal(bitDepthParam.label, '位深度');
  assert.equal(bitDepthParam.default, 'auto');

  // 动态 options：格式变化后由服务端重新求值统一 bitDepth 参数。
  const resolveResponse = await fetch(`${BASE}/api/operations/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileId: up.fileId,
      operationId: 'audio.convert',
      params: { format: 'alac' },
    }),
  });
  assert.equal(resolveResponse.status, 200);
  const resolved = await resolveResponse.json();
  const resolvedDepth = resolved.params.find((p) => p.key === 'bitDepth');
  assert.equal(resolvedDepth.label, '位深度');
  assert.deepEqual(
    resolvedDepth.options.map((option) => option.value),
    ['auto', '16', '24'],
  );

  const run = await runAndDownload(
    up.fileId,
    'audio.convert',
    { format: 'alac', bitDepth: '24' },
    'extra-alac-24bit.m4a',
  );
  const probed = await probe(run.outputPath);
  const info = summary(probed);
  assert.equal(info.audio.codec, 'alac');
  assert.equal(info.audio.sampleRate, 44100);
  assert.equal(info.audio.channels, 2);
  assert.equal(info.audio.bitDepth, 24);
  assert.ok(info.duration > 2.8 && info.duration < 3.2);
  assert.match(info.format, /mp4|m4a/);
  await decodeCheck(run.outputPath);

  // 默认 auto：用 24bit 源验证“保持源位深”。
  const autoUp = await upload('source24.wav');
  const autoRun = await runAndDownload(
    autoUp.fileId,
    'audio.convert',
    { format: 'alac' },
    'extra-alac-auto-24bit.m4a',
  );
  const autoInfo = summary(await probe(autoRun.outputPath));
  assert.equal(autoInfo.audio.codec, 'alac');
  assert.equal(autoInfo.audio.bitDepth, 24);
  await decodeCheck(autoRun.outputPath);

  return {
    ...info,
    outputName: run.job.outputName,
    formatLabels: formatParam.options.map((option) => option.label),
    bitDepthDefault: bitDepthParam.default,
    auto24BitSource: {
      codec: autoInfo.audio.codec,
      bitDepth: autoInfo.audio.bitDepth,
      outputName: autoRun.job.outputName,
    },
    decode: 'ok',
  };
});

// 额外检查：输出文件名模板、服务端预览与最终 outputName 一致。
await runTest('extra4', '输出文件名模板与预览', async () => {
  const up = await upload('tagged.mp3');
  assert.equal(up.media.metadata.album_artist, 'Album Artist');
  assert.equal(up.media.metadata.title, 'Track Title');

  const template = '%album artist% - %title%';
  const previewResponse = await fetch(`${BASE}/api/output-name/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileId: up.fileId,
      operationId: 'audio.convert',
      params: { format: 'wav' },
      template,
    }),
  });
  assert.equal(previewResponse.status, 200);
  const previewBody = await previewResponse.json();
  assert.equal(previewBody.preview, 'Album Artist - Track Title.wav');

  const run = await runAndDownload(
    up.fileId,
    'audio.convert',
    { format: 'wav' },
    'extra-name-template.wav',
    template,
  );
  assert.equal(run.job.outputName, previewBody.preview);
  const probed = await probe(run.outputPath);
  assert.equal(audioStream(probed).codec_name, 'pcm_s16le');
  await decodeCheck(run.outputPath);

  // 没有标签时，默认模板回退到源文件名。
  const untagged = await upload('source.mp3');
  const fallbackResponse = await fetch(`${BASE}/api/output-name/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileId: untagged.fileId,
      operationId: 'audio.convert',
      params: { format: 'wav' },
      template,
    }),
  });
  assert.equal(fallbackResponse.status, 200);
  const fallbackBody = await fallbackResponse.json();
  assert.equal(fallbackBody.preview, 'source.wav');

  return {
    template,
    metadata: {
      album_artist: up.media.metadata.album_artist,
      title: up.media.metadata.title,
    },
    preview: previewBody.preview,
    jobOutputName: run.job.outputName,
    fallbackPreview: fallbackBody.preview,
    decode: 'ok',
  };
});

// 额外检查：FLAC 32bit 真实位深。
await runTest('extra5', 'FLAC 32bit 转换', async () => {
  const up = await upload('source.wav');
  const ops = await operations(up.fileId);
  const convert = ops.find((op) => op.id === 'audio.convert');
  const formatParam = convert.params.find((p) => p.key === 'format');
  assert.ok(formatParam.options.some((option) => option.value === 'flac'));
  const bitDepthParam = convert.params.find((p) => p.key === 'bitDepth');
  assert.equal(bitDepthParam.default, 'auto');
  const run = await runAndDownload(
    up.fileId,
    'audio.convert',
    { format: 'flac', bitDepth: '32' },
    'extra-flac-32bit.flac',
  );
  const probed = await probe(run.outputPath);
  const info = summary(probed);
  assert.equal(info.audio.codec, 'flac');
  assert.equal(info.audio.sampleRate, 44100);
  assert.equal(info.audio.channels, 2);
  assert.equal(info.audio.bitDepth, 32);
  await decodeCheck(run.outputPath);
  return {
    ...info,
    outputName: run.job.outputName,
    bitDepthDefault: bitDepthParam.default,
    decode: 'ok',
  };
});

// 额外检查：转换时保留用户元数据与封面图。
await runTest('extra6', '转换保留元数据与封面', async () => {
  const up = await upload('tagged-cover.mp3');
  assert.equal(up.media.metadata.title, 'Track Title');
  assert.equal(up.media.metadata.artist, 'Track Artist');
  assert.equal(up.media.metadata.album_artist, 'Album Artist');
  assert.equal(up.media.metadata.album, 'Test Album');
  assert.equal(up.media.metadata.date, '2026');
  assert.equal(up.media.metadata.track, '3/12');
  assert.equal(up.media.metadata.genre, 'Test Genre');
  assert.equal(up.media.metadata.comment, 'Hello Comment');
  assert.ok(
    up.media.streams.some((stream) => stream.attachedPic),
    '源文件应有 attached_pic 封面流',
  );
  const sourceCoverHash = await hashFile(path.join(FIXTURES, 'cover.png'));

  const targets = [
    {
      format: 'mp3',
      ext: 'mp3',
      params: { format: 'mp3', mp3Mode: 'cbr', mp3Bitrate: '320k' },
    },
    { format: 'flac', ext: 'flac', params: { format: 'flac', bitDepth: '16' } },
    { format: 'm4a', ext: 'm4a', params: { format: 'm4a', aacBitrate: '192k' } },
    { format: 'alac', ext: 'm4a', params: { format: 'alac' } },
  ];

  const outputs = [];
  for (const target of targets) {
    // 每个作业结束后会清理输入文件，因此每个目标格式重新上传同一源文件。
    const current = await upload('tagged-cover.mp3');
    const localName = `extra-cover-${target.format}.${target.ext}`;
    const run = await runAndDownload(
      current.fileId,
      'audio.convert',
      target.params,
      localName,
    );
    const probed = await probe(run.outputPath);
    const tags = lowerCaseTags(probed);
    assertUserTags(tags);
    assert.ok(attachedPicture(probed), `${target.format} 输出缺少封面流`);

    const coverPath = path.join(OUTPUTS, `extra-cover-${target.format}-cover.png`);
    const coverHash = await extractCover(run.outputPath, coverPath);
    assert.equal(coverHash, sourceCoverHash, `${target.format} 封面字节发生变化`);
    await decodeCheck(run.outputPath);

    outputs.push({
      format: target.format,
      audioCodec: audioStream(probed).codec_name,
      tags: Object.fromEntries(
        Object.keys(EXPECTED_USER_TAGS).map((key) => [key, tags[key]]),
      ),
      coverStream: attachedPicture(probed)?.codec_name,
      coverSha256: coverHash,
    });
  }

  return {
    sourceTags: up.media.metadata,
    sourceCoverSha256: sourceCoverHash,
    outputs,
  };
});

// 额外检查：stream copy 提取也保留标签与封面，且音频参数不变。
await runTest('extra7', '提取保留元数据与封面', async () => {
  const up = await upload('tagged-cover.mp4');
  const sourceAudio = up.media.audio;
  assert.ok(sourceAudio);
  assert.ok(up.media.streams.some((stream) => stream.attachedPic));
  const sourceCoverHash = await hashFile(path.join(FIXTURES, 'cover.png'));

  const run = await runAndDownload(
    up.fileId,
    'audio.extract',
    { mode: 'copy', container: 'm4a' },
    'extra-extract-cover.m4a',
  );
  const probed = await probe(run.outputPath);
  const outputAudio = audioStream(probed);
  const tags = lowerCaseTags(probed);
  assert.equal(outputAudio.codec_name, sourceAudio.codec);
  assert.equal(Number(outputAudio.sample_rate), sourceAudio.sampleRate);
  assert.equal(outputAudio.channels, sourceAudio.channels);
  assertUserTags(tags);
  assert.ok(attachedPicture(probed), '提取输出缺少封面流');
  const coverHash = await extractCover(
    run.outputPath,
    path.join(OUTPUTS, 'extra-extract-cover.png'),
  );
  assert.equal(coverHash, sourceCoverHash, '提取输出封面字节发生变化');
  await decodeCheck(run.outputPath);

  return {
    codec: outputAudio.codec_name,
    sampleRate: Number(outputAudio.sample_rate),
    channels: outputAudio.channels,
    tags: Object.fromEntries(
      Object.keys(EXPECTED_USER_TAGS).map((key) => [key, tags[key]]),
    ),
    coverSha256: coverHash,
    outputName: run.job.outputName,
  };
});

console.log('\n===== ACCEPTANCE SUMMARY =====');
for (const item of results) {
  console.log(`${item.status.padEnd(4)}  #${item.number}  ${item.title}`);
}
const failed = results.filter((item) => item.status === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length > 0) {
  process.exitCode = 1;
}

