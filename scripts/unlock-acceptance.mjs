/**
 * 加密音频解密 / APE / copy-convert 模式验收。
 *
 * 前置条件：后端运行在 API_BASE（默认 http://127.0.0.1:6767），
 * 且 .test-artifacts 下已生成 unlock-*、sample.ape 等样本。
 *
 * 运行：node scripts/unlock-acceptance.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG, FFPROBE, FIXTURES, OUTPUTS } from './runtime.mjs';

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
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
  ]);
  if (code !== 0) throw new Error(`ffprobe 失败：${stderr}`);
  return JSON.parse(stdout);
}

function audioStream(probed) {
  return (probed.streams ?? []).find((stream) => stream.codec_type === 'audio');
}

function attachedPicture(probed) {
  return (probed.streams ?? []).find(
    (stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic === 1,
  );
}

function tags(probed) {
  return Object.fromEntries(
    Object.entries(probed.format?.tags ?? {}).map(([key, value]) => [
      key.toLowerCase(),
      String(value),
    ]),
  );
}

async function audioMd5(file) {
  const { code, stdout, stderr } = await runProcess(FFMPEG, [
    '-v', 'error', '-i', file, '-map', '0:a:0', '-c', 'copy', '-f', 'md5', '-',
  ]);
  assert.equal(code, 0, `音频流 MD5 失败：${stderr}`);
  return stdout.trim();
}

async function pcmMd5(file) {
  const { code, stdout, stderr } = await runProcess(FFMPEG, [
    '-v', 'error', '-i', file, '-map', '0:a:0', '-c:a', 'pcm_s16le', '-f', 'md5', '-',
  ]);
  assert.equal(code, 0, `PCM MD5 失败：${stderr}`);
  return stdout.trim();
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

async function waitJob(jobId, timeoutMs = 120_000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    const response = await fetch(`${BASE}/api/jobs/${encodeURIComponent(jobId)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(`查询作业失败 ${response.status}: ${JSON.stringify(data)}`);
    last = data;
    if (data.status === 'error') throw new Error(`作业失败：${data.error}`);
    if (data.status === 'done') return data;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`等待作业超时；最后状态：${JSON.stringify(last)}`);
}

async function startRun(fileId, operationId, params, outputNameTemplate) {
  const response = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileId, operationId, params, outputNameTemplate }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`提交失败 ${response.status}: ${JSON.stringify(data)}`);
  return data;
}

async function runAndDownload(fileId, operationId, params, outputName, template = '%filename%') {
  const started = await startRun(fileId, operationId, params, template);
  const job = await waitJob(started.jobId);
  const response = await fetch(`${BASE}/api/jobs/${started.jobId}/download`);
  assert.equal(response.status, 200);
  const buffer = Buffer.from(await response.arrayBuffer());
  const outputPath = path.join(OUTPUTS, outputName);
  await writeFile(outputPath, buffer);
  return { job, outputPath, jobId: started.jobId };
}

async function runTest(number, title, fn) {
  process.stdout.write(`\n[${number}] ${title}\n`);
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

function assertWarning(hint, expected) {
  assert.ok(hint, '缺少警告 hint');
  assert.equal(hint, expected);
}

const LOSSY_TO_LOSSY = '警告：有损 → 有损，会再次压缩，音质会进一步下降。';
const LOSSY_TO_LOSSLESS = '警告：有损 → 无损，无损封装不会恢复已经丢失的音质。';

await mkdir(OUTPUTS, { recursive: true });

const health = await fetch(`${BASE}/api/health`).then((response) => response.json());
assert.equal(health.ok, true);
assert.equal(health.musicKey?.available, true, 'MusicKey 未就绪');
const plainMp3Md5 = await audioMd5(path.join(FIXTURES, 'unlock-plain.mp3'));
const plainFlacMd5 = await audioMd5(path.join(FIXTURES, 'unlock-plain.flac'));

await runTest(1, 'NCM 解密：默认 Stream Copy、标签/封面与 MD5', async () => {
  const up = await upload('unlock-tone.ncm');
  assert.equal(up.media.mediaType, 'audio');
  assert.equal(up.media.audio.codec, 'mp3');
  const ops = await operations(up.fileId);
  assert.equal(ops[0]?.id, 'audio.unlock', '加密文件应默认展示 audio.unlock');
  const unlock = ops.find((op) => op.id === 'audio.unlock');
  const mode = unlock.params.find((param) => param.key === 'mode');
  const container = unlock.params.find((param) => param.key === 'container');
  assert.equal(mode.default, 'copy');
  assert.equal(container.default, 'mp3');
  const run = await runAndDownload(
    up.fileId,
    'audio.unlock',
    { mode: 'copy', container: 'mp3' },
    'unlock-ncm-copy.mp3',
  );
  const probed = await probe(run.outputPath);
  assert.equal(audioStream(probed)?.codec_name, 'mp3');
  assert.ok(attachedPicture(probed), 'NCM 解密输出丢失封面');
  assert.equal(tags(probed).title, 'Encrypted Tone');
  assert.equal(tags(probed).artist, 'Test Artist');
  assert.equal(await audioMd5(run.outputPath), plainMp3Md5);
  assert.equal(run.job.outputName, 'unlock-tone.mp3');
  return {
    codec: audioStream(probed)?.codec_name,
    cover: attachedPicture(probed)?.codec_name,
    outputName: run.job.outputName,
  };
});

await runTest(2, 'QMC v1 / v2 解密与 Stream Copy', async () => {
  const qmc1 = await upload('unlock-tone.qmc0');
  const qmc1Ops = await operations(qmc1.fileId);
  assert.equal(qmc1Ops[0]?.id, 'audio.unlock');
  const run1 = await runAndDownload(
    qmc1.fileId,
    'audio.unlock',
    { mode: 'copy', container: 'mp3' },
    'unlock-qmc1.mp3',
  );
  assert.equal(await audioMd5(run1.outputPath), plainMp3Md5);

  const qmc2 = await upload('unlock-tone.mflac');
  assert.equal(qmc2.media.audio.codec, 'flac');
  const run2 = await runAndDownload(
    qmc2.fileId,
    'audio.unlock',
    { mode: 'copy', container: 'flac' },
    'unlock-qmc2.flac',
  );
  assert.equal(await audioMd5(run2.outputPath), plainFlacMd5);
  return { qmc1: 'mp3', qmc2: 'flac' };
});

await runTest(3, 'KGM / KWM / .kgm.flac 双后缀与输出基名', async () => {
  for (const [file, output] of [
    ['unlock-tone.kgm', 'unlock-kgm.mp3'],
    ['unlock-tone.kwm', 'unlock-kwm.mp3'],
  ]) {
    const up = await upload(file);
    assert.equal(up.media.audio.codec, 'mp3');
    assert.equal((await operations(up.fileId))[0]?.id, 'audio.unlock');
    const run = await runAndDownload(
      up.fileId,
      'audio.unlock',
      { mode: 'copy', container: 'mp3' },
      output,
    );
    assert.equal(await audioMd5(run.outputPath), plainMp3Md5);
  }

  const compound = await upload('unlock-tone.kgm.flac');
  assert.equal(compound.media.audio.codec, 'mp3');
  const preview = await fetch(`${BASE}/api/output-name/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileId: compound.fileId,
      operationId: 'audio.unlock',
      params: { mode: 'copy', container: 'mp3' },
      template: '%filename%',
    }),
  }).then((response) => response.json());
  assert.equal(preview.preview, 'unlock-tone.mp3');
  const run = await runAndDownload(
    compound.fileId,
    'audio.unlock',
    { mode: 'copy', container: 'mp3' },
    'unlock-compound.mp3',
  );
  assert.equal(run.job.outputName, 'unlock-tone.mp3');
  assert.equal(await audioMd5(run.outputPath), plainMp3Md5);
  return { preview: preview.preview, outputName: run.job.outputName };
});

await runTest(4, '解密后一键转换格式', async () => {
  const up = await upload('unlock-tone.ncm');
  const run = await runAndDownload(
    up.fileId,
    'audio.unlock',
    { mode: 'convert', format: 'flac' },
    'unlock-ncm-convert.flac',
  );
  const probed = await probe(run.outputPath);
  assert.equal(audioStream(probed)?.codec_name, 'flac');
  const ops = await operations(up.fileId).catch(() => null);
  return { codec: 'flac', sourceGone: ops === null || ops.length === 0 };
});

await runTest(5, '有损转换警告（音频转换 / 解密转换 / 音轨提取）', async () => {
  const mp3 = await upload('unlock-plain.mp3');
  const mp3Ops = await operations(mp3.fileId);
  assert.equal(mp3Ops.some((op) => op.id === 'audio.unlock'), false);
  const convert = mp3Ops.find((op) => op.id === 'audio.convert');
  const format = convert.params.find((param) => param.key === 'format');
  const hints = Object.fromEntries(format.options.map((item) => [item.value, item.hint]));
  assertWarning(hints.mp3, LOSSY_TO_LOSSY);
  assertWarning(hints.m4a, LOSSY_TO_LOSSY);
  assertWarning(hints.wav, LOSSY_TO_LOSSLESS);
  assertWarning(hints.flac, LOSSY_TO_LOSSLESS);
  assertWarning(hints.alac, LOSSY_TO_LOSSLESS);

  const wav = await upload('source.wav');
  const wavConvert = (await operations(wav.fileId)).find((op) => op.id === 'audio.convert');
  const wavFormat = wavConvert.params.find((param) => param.key === 'format');
  for (const option of wavFormat.options) {
    assert.ok(!option.hint?.includes('有损'), `WAV 不应出现警告：${option.hint}`);
  }

  const ape = await upload('sample.ape');
  const apeConvert = (await operations(ape.fileId)).find((op) => op.id === 'audio.convert');
  const apeFormat = apeConvert.params.find((param) => param.key === 'format');
  for (const option of apeFormat.options) {
    assert.ok(!option.hint?.includes('有损'), `APE 不应出现警告：${option.hint}`);
  }

  const video = await upload('video-aac.mp4');
  const extract = (await operations(video.fileId)).find((op) => op.id === 'audio.extract');
  const extractFormat = extract.params.find((param) => param.key === 'format');
  const extractHints = Object.fromEntries(
    extractFormat.options.map((item) => [item.value, item.hint]),
  );
  assertWarning(extractHints.mp3, LOSSY_TO_LOSSY);
  assertWarning(extractHints.wav, LOSSY_TO_LOSSLESS);

  return { mp3: hints, video: extractHints };
});

await runTest(6, '视频音轨提取的 Copy / Convert 模式', async () => {
  const video = await upload('video-aac.mp4');
  const extract = (await operations(video.fileId)).find((op) => op.id === 'audio.extract');
  const mode = extract.params.find((param) => param.key === 'mode');
  assert.equal(mode.default, 'copy');
  const copy = await runAndDownload(
    video.fileId,
    'audio.extract',
    { mode: 'copy', container: 'm4a' },
    'unlock-video-copy.m4a',
  );
  const copyProbe = await probe(copy.outputPath);
  assert.equal(audioStream(copyProbe)?.codec_name, 'aac');

  const video2 = await upload('video-aac.mp4');
  const convert = await runAndDownload(
    video2.fileId,
    'audio.extract',
    { mode: 'convert', format: 'mp3' },
    'unlock-video-convert.mp3',
  );
  const convertProbe = await probe(convert.outputPath);
  assert.equal(audioStream(convertProbe)?.codec_name, 'mp3');

  const unsupported = await upload('video-unsupported.mkv');
  const unsupportedExtract = (await operations(unsupported.fileId)).find(
    (op) => op.id === 'audio.extract',
  );
  const unsupportedMode = unsupportedExtract.params.find((param) => param.key === 'mode');
  assert.equal(unsupportedMode.default, 'convert');
  assert.equal(
    unsupportedMode.options.find((option) => option.value === 'copy')?.disabled,
    true,
  );
  const converted = await runAndDownload(
    unsupported.fileId,
    'audio.extract',
    { mode: 'convert', format: 'm4a' },
    'unlock-video-no-copy.m4a',
  );
  assert.equal(audioStream(await probe(converted.outputPath))?.codec_name, 'aac');
  return { copy: 'aac', convert: 'mp3', noCopyFallback: 'aac' };
});

await runTest(7, 'APE 解码到 FLAC / PCM 一致性', async () => {
  const up = await upload('sample.ape');
  assert.equal(up.media.audio.codec, 'ape');
  const ops = await operations(up.fileId);
  assert.equal(ops.some((op) => op.id === 'audio.unlock'), false);
  const convert = ops.find((op) => op.id === 'audio.convert');
  assert.ok(convert);
  const run = await runAndDownload(
    up.fileId,
    'audio.convert',
    { format: 'flac', sampleRate: 'auto', channels: 'auto', bitDepth: 'auto' },
    'unlock-ape.flac',
  );
  const probed = await probe(run.outputPath);
  assert.equal(audioStream(probed)?.codec_name, 'flac');
  assert.ok(Math.abs(Number(probed.format.duration) - up.media.durationSec) < 0.2);
  const direct = await pcmMd5(path.join(FIXTURES, 'sample.ape'));
  const output = await pcmMd5(run.outputPath);
  assert.equal(output, direct);
  return { codec: 'flac', duration: Number(probed.format.duration), pcm: 'match' };
});

await runTest(8, 'MusicKey health 与普通文件隔离', async () => {
  const again = await fetch(`${BASE}/api/health`).then((response) => response.json());
  assert.equal(again.musicKey.available, true);
  assert.equal(again.operations.includes('audio.unlock'), true);
  const normal = await upload('unlock-plain.mp3');
  assert.equal((await operations(normal.fileId)).some((op) => op.id === 'audio.unlock'), false);
  return { musicKey: again.musicKey.source, normalIsolated: true };
});

console.log('\n================ 加密音频 / APE 验收汇总 ================');
for (const result of results) {
  console.log(`${result.status.padEnd(4)} ${result.title}`);
}
const failed = results.filter((result) => result.status === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) process.exitCode = 1;
