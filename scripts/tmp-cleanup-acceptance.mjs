/**
 * 临时目录清扫逻辑的独立验证（不启动服务、不占端口、不触碰 server/tmp）。
 * 运行前需先构建服务端（npm --workspace server run build）。
 * 命令：npm run test:tmp-cleanup
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULE_URL = pathToFileURL(path.join(ROOT, 'server', 'dist', 'tmp-store.js')).href;

let tmpStore;
try {
  tmpStore = await import(MODULE_URL);
} catch (error) {
  console.error('[tmp-cleanup-acceptance] 无法加载 dist 产物，请先运行 npm --workspace server run build');
  throw error;
}
const { purgeTmpDir, resolveTmpDir, sweepTmpDir } = tmpStore;

const HOUR_MS = 60 * 60 * 1000;
const OLD = new Date(Date.now() - 3 * HOUR_MS);
const NEW = new Date();

const sandbox = await mkdtemp(path.join(os.tmpdir(), 'easy-ffmpeg-tmp-check-'));
const dir = path.join(sandbox, 'tmp');
await mkdir(dir, { recursive: true });

async function touch(filePath, content, mtime) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
  await utimes(filePath, mtime, mtime);
}

async function exists(filePath) {
  return stat(filePath).then(
    () => true,
    () => false,
  );
}

try {
  // resolveTmpDir：默认 server/tmp，环境变量优先。
  const previousOverride = process.env.EASYFFMPEG_TMP_DIR;
  delete process.env.EASYFFMPEG_TMP_DIR;
  assert.equal(resolveTmpDir(path.join(ROOT, 'server')), path.join(ROOT, 'server', 'tmp'));
  process.env.EASYFFMPEG_TMP_DIR = path.join(sandbox, 'override');
  assert.equal(resolveTmpDir(path.join(ROOT, 'server')), path.join(sandbox, 'override'));
  if (previousOverride === undefined) delete process.env.EASYFFMPEG_TMP_DIR;
  else process.env.EASYFFMPEG_TMP_DIR = previousOverride;

  // sweepTmpDir：旧文件删、新文件留、keep 内旧文件留。
  const oldFile = path.join(dir, 'old.bin');
  const newFile = path.join(dir, 'new.bin');
  const keptFile = path.join(dir, 'kept.bin');
  await touch(oldFile, 'old-old-old', OLD);
  await touch(newFile, 'new', NEW);
  await touch(keptFile, 'kept-old', OLD);

  // sweepTmpDir：旧目录递归删、目录内含新文件则整体保留、受 keep 保护目录保留。
  const oldDirFile = path.join(dir, 'old-dir', 'child.bin');
  await touch(oldDirFile, 'old-dir', OLD);
  await utimes(path.join(dir, 'old-dir'), OLD, OLD);

  const mixedDirOld = path.join(dir, 'mixed-dir', 'old.bin');
  const mixedDirNew = path.join(dir, 'mixed-dir', 'new.bin');
  await touch(mixedDirOld, 'old', OLD);
  await touch(mixedDirNew, 'new', NEW);

  const keptDirFile = path.join(dir, 'kept-dir', 'child.bin');
  await touch(keptDirFile, 'kept-dir', OLD);
  await utimes(path.join(dir, 'kept-dir'), OLD, OLD);

  const result = await sweepTmpDir({
    dir,
    maxAgeMs: HOUR_MS,
    keep: new Set([keptFile, path.join(keptDirFile)]),
  });

  assert.equal(await exists(oldFile), false, '超龄文件应删除');
  assert.equal(await exists(newFile), true, '新文件应保留');
  assert.equal(await exists(keptFile), true, 'keep 内超龄文件应保留');
  assert.equal(await exists(path.join(dir, 'old-dir')), false, '超龄目录应递归删除');
  assert.equal(await exists(mixedDirNew), true, '含新文件的目录整体保留');
  assert.equal(await exists(mixedDirOld), false, '保留目录内的超龄文件仍应删除');
  assert.equal(await exists(keptDirFile), true, 'keep 内目录的超龄文件应保留');
  assert.equal(result.failed, 0);
  assert.ok(result.deletedEntries >= 3, `应至少删除 3 项，实际 ${result.deletedEntries}`);
  assert.ok(result.deletedBytes > 0);

  // 目录不存在：返回零结果，不抛出。
  const missing = await sweepTmpDir({ dir: path.join(sandbox, 'missing'), maxAgeMs: HOUR_MS });
  assert.deepEqual(missing, { deletedEntries: 0, deletedBytes: 0, failed: 0 });

  // purgeTmpDir：删除全部条目（含子目录），保留目录本身，不存在目录返回零结果。
  const purgeTarget = path.join(sandbox, 'purge');
  const purgeSub = path.join(purgeTarget, 'sub');
  await touch(path.join(purgeTarget, 'a.bin'), 'a', NEW);
  await touch(path.join(purgeSub, 'b.bin'), 'bb', NEW);
  const purged = await purgeTmpDir(purgeTarget);
  assert.equal(await exists(purgeTarget), true, 'purge 后目录本身应保留');
  assert.equal(await exists(path.join(purgeTarget, 'a.bin')), false);
  assert.equal(await exists(purgeSub), false);
  assert.equal(purged.failed, 0);
  assert.equal(purged.deletedEntries, 2);

  const purgeMissing = await purgeTmpDir(path.join(sandbox, 'purge-missing'));
  assert.deepEqual(purgeMissing, { deletedEntries: 0, deletedBytes: 0, failed: 0 });

  console.log('[tmp-cleanup-acceptance] 全部通过');
} finally {
  await rm(sandbox, { recursive: true, force: true }).catch(() => undefined);
}
