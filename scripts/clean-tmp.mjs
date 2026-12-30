/**
 * 手工清理 easyFFmpeg 临时目录。
 *
 * 用法：
 *   node scripts/clean-tmp.mjs                        清空目标目录的全部条目（保留目录本身）
 *   node scripts/clean-tmp.mjs --dry-run              只统计，不删除
 *   node scripts/clean-tmp.mjs --older-than-hours 24  只删旧于 24 小时的条目
 *
 * 目标目录优先级：环境变量 EASYFFMPEG_TMP_DIR，其次 server/tmp。
 * 该脚本不依赖构建产物，可在服务停止后直接运行。
 */

import { lstat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DIR = path.join(ROOT, 'server', 'tmp');

function parseArgs(argv) {
  let dryRun = false;
  let olderThanHours = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--older-than-hours' || arg.startsWith('--older-than-hours=')) {
      const raw = arg.includes('=')
        ? arg.slice('--older-than-hours='.length)
        : argv[(i += 1)];
      const value = Number(raw);
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`--older-than-hours 需要正数，收到：${raw ?? '(空)'}`);
      }
      olderThanHours = value;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：node scripts/clean-tmp.mjs [--dry-run] [--older-than-hours N]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  return { dryRun, olderThanHours };
}

function resolveTarget() {
  const override = process.env.EASYFFMPEG_TMP_DIR?.trim();
  const target = path.resolve(override || DEFAULT_DIR);
  const forbidden = new Set(
    [path.parse(target).root, ROOT, os.homedir()].map((item) => path.resolve(item).toLowerCase()),
  );
  if (forbidden.has(target.toLowerCase())) {
    throw new Error(`拒绝清理危险路径：${target}`);
  }
  return target;
}

/**
 * 递归分析条目。
 * 返回子树最新 mtime、子树总字节，以及需要删除的条目列表（含各自字节）。
 * 目录的年龄按其后代最新 mtime 判定；不跟随符号链接。
 */
async function analyze(entryPath, deadline) {
  let info;
  try {
    info = await lstat(entryPath);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }

  if (!info.isDirectory()) {
    const expired = deadline === null || info.mtimeMs <= deadline;
    return {
      latestMtimeMs: info.mtimeMs,
      bytes: info.size,
      deleteTargets: expired ? [{ path: entryPath, bytes: info.size }] : [],
    };
  }

  let latestMtimeMs = info.mtimeMs;
  let bytes = 0;
  const childResults = [];
  const children = await readdir(entryPath).catch(() => []);
  for (const child of children) {
    const result = await analyze(path.join(entryPath, child), deadline);
    if (!result) continue;
    childResults.push(result);
    bytes += result.bytes;
    latestMtimeMs = Math.max(latestMtimeMs, result.latestMtimeMs);
  }

  // 整个目录都已过期：一次删掉，子项不再单独列出。
  if (deadline === null || latestMtimeMs <= deadline) {
    return { latestMtimeMs, bytes, deleteTargets: [{ path: entryPath, bytes }] };
  }

  // 目录整体还新：只删其中已过期的子项。
  return {
    latestMtimeMs,
    bytes,
    deleteTargets: childResults.flatMap((result) => result.deleteTargets),
  };
}

function formatBytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

const { dryRun, olderThanHours } = parseArgs(process.argv.slice(2));
const target = resolveTarget();

let names;
try {
  names = await readdir(target);
} catch (error) {
  if (error.code === 'ENOENT') {
    console.log(`[clean-tmp] 目录不存在，跳过：${target}`);
    process.exit(0);
  }
  throw error;
}

const deadline = olderThanHours === null ? null : Date.now() - olderThanHours * 60 * 60 * 1000;
console.log(`[clean-tmp] 目标：${target}`);
if (olderThanHours !== null) {
  console.log(`[clean-tmp] 只清理旧于 ${olderThanHours} 小时的条目`);
}

const targets = [];
let failed = 0;
for (const name of names) {
  const full = path.join(target, name);
  try {
    const result = await analyze(full, deadline);
    if (result) for (const item of result.deleteTargets) targets.push(item);
  } catch (error) {
    failed += 1;
    console.error(`[clean-tmp] 无法统计 ${full}: ${error instanceof Error ? error.message : error}`);
  }
}

const plannedBytes = targets.reduce((sum, item) => sum + item.bytes, 0);
console.log(`[clean-tmp] 待删除 ${targets.length} 个条目，约 ${formatBytes(plannedBytes)}`);
if (dryRun) {
  console.log('[clean-tmp] --dry-run：未执行删除');
  process.exit(failed > 0 ? 1 : 0);
}

let deleted = 0;
let deletedBytes = 0;
for (const item of targets) {
  try {
    const exists = await lstat(item.path).catch(() => null);
    if (!exists) continue;
    await rm(item.path, { recursive: true, force: true });
    deleted += 1;
    deletedBytes += item.bytes;
  } catch (error) {
    failed += 1;
    console.error(`[clean-tmp] 删除失败 ${item.path}: ${error instanceof Error ? error.message : error}`);
  }
}

console.log(`[clean-tmp] 已删除 ${deleted} 个条目，释放约 ${formatBytes(deletedBytes)}`);
if (failed > 0) {
  console.log(`[clean-tmp] ${failed} 个条目处理失败（可能正被占用），请关闭服务后重试`);
  process.exitCode = 1;
}
