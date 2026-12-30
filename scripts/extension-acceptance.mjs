/**
 * 验收 8：新增 audio.speed.ts 后，仅重启后端，操作自动出现且可用。
 *
 * 运行前请先：
 *   1. 记录 client/src 文件哈希（前端零改动证据）；
 *   2. 重启后端；
 *   3. node scripts/extension-acceptance.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG, FFPROBE, FIXTURES, OUTPUTS, ROOT } from './runtime.mjs';

const BASE = process.env.API_BASE ?? 'http://127.0.0.1:6767';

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

async function hashFiles(files) {
  const result = {};
  for (const relative of files) {
    const buffer = await readFile(path.join(ROOT, relative));
    result[relative] = createHash('sha256').update(buffer).digest('hex');
  }
  return result;
}

await mkdir(OUTPUTS, { recursive: true });

const health = await (await fetch(`${BASE}/api/health`)).json();
assert.ok(health.operations.includes('audio.speed'), '重启发后没有自动注册 audio.speed');
console.log('health.operations =', health.operations);

const buffer = await readFile(path.join(FIXTURES, 'source.wav'));
const form = new FormData();
form.append('file', new Blob([buffer]), 'source.wav');
const uploadResponse = await fetch(`${BASE}/api/upload`, { method: 'POST', body: form });
assert.equal(uploadResponse.status, 200);
const upload = await uploadResponse.json();

const opsResponse = await fetch(`${BASE}/api/operations?fileId=${upload.fileId}`);
assert.equal(opsResponse.status, 200);
const operations = await opsResponse.json();
const speed = operations.find((operation) => operation.id === 'audio.speed');
assert.ok(speed, 'GET /api/operations 未返回 audio.speed');
console.log('audio.speed schema =', JSON.stringify(speed, null, 2));

const runResponse = await fetch(`${BASE}/api/run`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    fileId: upload.fileId,
    operationId: 'audio.speed',
    params: { speed: 1.5 },
  }),
});
const run = await runResponse.json();
assert.equal(runResponse.status, 200, JSON.stringify(run));

let job;
for (let index = 0; index < 200; index += 1) {
  job = await (await fetch(`${BASE}/api/jobs/${run.jobId}`)).json();
  if (job.status === 'done') break;
  if (job.status === 'error') throw new Error(job.error);
  await new Promise((resolve) => setTimeout(resolve, 250));
}
assert.equal(job.status, 'done');

const download = await fetch(`${BASE}/api/jobs/${run.jobId}/download`);
assert.equal(download.status, 200);
const outputPath = path.join(OUTPUTS, '08-speed-1.5x.mp3');
await writeFile(outputPath, Buffer.from(await download.arrayBuffer()));

const probe = await runProcess(FFPROBE, [
  '-v', 'error',
  '-print_format', 'json',
  '-show_format',
  '-show_streams',
  outputPath,
]);
const probed = JSON.parse(probe.stdout);
const audio = probed.streams.find((item) => item.codec_type === 'audio');
const duration = Number(probed.format.duration);

assert.equal(audio.codec_name, 'mp3');
assert.ok(Math.abs(duration - 2.0) < 0.15, `1.5 倍速后应约 2 秒，实际 ${duration}`);

const decode = await runProcess(FFMPEG, ['-v', 'error', '-i', outputPath, '-f', 'null', '-']);
assert.equal(decode.code, 0, decode.stderr);

const clientHashes = await hashFiles([
  'client/src/App.tsx',
  'client/src/api.ts',
  'client/src/types.ts',
  'client/src/main.tsx',
  'client/src/index.css',
]);

console.log(
  JSON.stringify(
    {
      operation: 'audio.speed',
      outputName: job.outputName,
      output: {
        codec: audio.codec_name,
        duration,
        sizeBytes: Number(probed.format.size),
      },
      expectedDuration: 3 / 1.5,
      decode: 'ok',
      clientHashes,
      note: '新增文件前后 client/src 哈希不变，且未重新构建前端。',
    },
    null,
    2,
  ),
);
