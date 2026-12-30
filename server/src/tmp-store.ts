/**
 * 临时目录生命周期：启动清空与运行期孤儿扫描。
 *
 * 服务重启/崩溃后，内存中的作业表会丢失，上一进程写在 server/tmp 的
 * 上传输入、作业输出与中间文件就再没有清理依据。这里提供不依赖
 * Express/JobManager 的目录级清扫：
 * - purgeTmpDir：启动时清空全部遗留条目（仅当端口绑定成功后调用）；
 * - sweepTmpDir：运行期删除超过 maxAgeMs 且不在 keep 中的条目。
 *
 * 安全约束：只用 lstat，不跟随符号链接；删除失败只计数并记录日志，不抛出。
 */

import { lstat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

export interface TmpCleanupResult {
  /** 实际删除的条目数（一个目录整体删除计一项）。 */
  deletedEntries: number;
  deletedBytes: number;
  /** 统计或删除失败的条目数。 */
  failed: number;
}

export interface TmpSweepOptions {
  dir: string;
  /** 早于 now - maxAgeMs 的条目才可能被删除。 */
  maxAgeMs: number;
  /** 仍在使用中的临时路径；其祖先目录也会被保留。 */
  keep?: ReadonlySet<string>;
  now?: number;
}

function zeroResult(): TmpCleanupResult {
  return { deletedEntries: 0, deletedBytes: 0, failed: 0 };
}

function normalizeForCompare(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isKeptPath(filePath: string, keep: ReadonlySet<string>): boolean {
  if (keep.size === 0) return false;
  const normalized = normalizeForCompare(filePath);
  const prefix = normalized.endsWith(path.sep) ? normalized : `${normalized}${path.sep}`;
  for (const entry of keep) {
    const candidate = normalizeForCompare(entry);
    if (candidate === normalized || candidate.startsWith(prefix)) return true;
  }
  return false;
}

/** 解析临时目录：EASYFFMPEG_TMP_DIR 优先，默认 server/tmp。 */
export function resolveTmpDir(serverRoot: string): string {
  const override = process.env.EASYFFMPEG_TMP_DIR?.trim();
  return override ? path.resolve(override) : path.join(serverRoot, 'tmp');
}

/** 递归统计条目字节数；文件占自身大小，目录占后代文件大小之和。 */
async function measureTree(entryPath: string): Promise<{ bytes: number; latestMtimeMs: number }> {
  try {
    const info = await lstat(entryPath);
    if (!info.isDirectory()) {
      // 不跟随符号链接：链接大小取自身。
      return { bytes: info.size, latestMtimeMs: info.mtimeMs };
    }

    let bytes = 0;
    let latestMtimeMs = info.mtimeMs;
    const children = await readdir(entryPath).catch(() => [] as string[]);
    for (const child of children) {
      const result = await measureTree(path.join(entryPath, child));
      bytes += result.bytes;
      latestMtimeMs = Math.max(latestMtimeMs, result.latestMtimeMs);
    }
    return { bytes, latestMtimeMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { bytes: 0, latestMtimeMs: 0 };
    throw error;
  }
}

interface SweepAnalysis {
  latestMtimeMs: number;
  bytes: number;
  /** 需要删除的条目路径（整目录时只含目录自身）。 */
  deleteTargets: string[];
  /** 子树内存在受 keep 保护的路径，父目录不能整体删除。 */
  hasProtected: boolean;
}

async function analyzeEntry(
  entryPath: string,
  deadline: number,
  keep: ReadonlySet<string>,
): Promise<SweepAnalysis | null> {
  let info;
  try {
    info = await lstat(entryPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }

  if (isKeptPath(entryPath, keep)) {
    // 子树整体保留；年龄不再重要，用 Infinity 防止父目录被整体删除。
    const measured = await measureTree(entryPath).catch(() => ({ bytes: 0, latestMtimeMs: Infinity }));
    return {
      latestMtimeMs: Infinity,
      bytes: measured.bytes,
      deleteTargets: [],
      hasProtected: true,
    };
  }

  if (!info.isDirectory()) {
    const expired = info.mtimeMs <= deadline;
    return {
      latestMtimeMs: info.mtimeMs,
      bytes: info.size,
      deleteTargets: expired ? [entryPath] : [],
      hasProtected: false,
    };
  }

  let latestMtimeMs = info.mtimeMs;
  let bytes = 0;
  const childResults: SweepAnalysis[] = [];
  const children = await readdir(entryPath).catch(() => [] as string[]);
  for (const child of children) {
    const result = await analyzeEntry(path.join(entryPath, child), deadline, keep);
    if (!result) continue;
    childResults.push(result);
    bytes += result.bytes;
    latestMtimeMs = Math.max(latestMtimeMs, result.latestMtimeMs);
  }

  const hasProtected = childResults.some((result) => result.hasProtected);
  // 整个目录都已过期且不含受保护路径：一次删掉，子项不再单独列出。
  if (!hasProtected && latestMtimeMs <= deadline) {
    return { latestMtimeMs, bytes, deleteTargets: [entryPath], hasProtected: false };
  }

  return {
    latestMtimeMs,
    bytes,
    deleteTargets: childResults.flatMap((result) => result.deleteTargets),
    hasProtected,
  };
}

async function removeTargets(targets: Array<{ path: string; bytes: number }>): Promise<TmpCleanupResult> {
  let deletedEntries = 0;
  let deletedBytes = 0;
  let failed = 0;

  for (const target of targets) {
    try {
      const exists = await lstat(target.path).catch(() => null);
      if (!exists) continue;
      await rm(target.path, { recursive: true, force: true });
      deletedEntries += 1;
      deletedBytes += target.bytes;
    } catch (error) {
      failed += 1;
      console.error(
        `[tmp-store] 删除失败 ${target.path}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  return { deletedEntries, deletedBytes, failed };
}

/** 清空目录下的全部直接子项（文件与目录递归），保留目录本身。 */
export async function purgeTmpDir(dir: string): Promise<TmpCleanupResult> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return zeroResult();
    throw error;
  }

  const targets: Array<{ path: string; bytes: number }> = [];
  let failed = 0;
  for (const name of names) {
    const full = path.join(dir, name);
    try {
      const measured = await measureTree(full);
      targets.push({ path: full, bytes: measured.bytes });
    } catch (error) {
      failed += 1;
      console.error(
        `[tmp-store] 无法统计 ${full}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  const result = await removeTargets(targets);
  return {
    deletedEntries: result.deletedEntries,
    deletedBytes: result.deletedBytes,
    failed: result.failed + failed,
  };
}

/**
 * 删除超过 maxAgeMs 且不在 keep 中的条目。
 * 目录的年龄按其后代最新 mtime 判定；不跟随符号链接。
 */
export async function sweepTmpDir(options: TmpSweepOptions): Promise<TmpCleanupResult> {
  const { dir, maxAgeMs } = options;
  const keep = options.keep ?? new Set<string>();
  const deadline = (options.now ?? Date.now()) - maxAgeMs;

  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return zeroResult();
    throw error;
  }

  const targets: Array<{ path: string; bytes: number }> = [];
  let failed = 0;
  for (const name of names) {
    const full = path.join(dir, name);
    try {
      const analysis = await analyzeEntry(full, deadline, keep);
      if (!analysis) continue;
      // 待删条目可能是目录或文件；其字节数在分析时已按实际删除范围给出。
      // 为保持字节统计准确：整目录删除时 targets 只含目录，这里补回其字节。
      for (const targetPath of analysis.deleteTargets) {
        if (targetPath === full && analysis.deleteTargets.length === 1) {
          targets.push({ path: targetPath, bytes: analysis.bytes });
        } else {
          const measured = await measureTree(targetPath).catch(() => ({ bytes: 0 }));
          targets.push({ path: targetPath, bytes: measured.bytes });
        }
      }
    } catch (error) {
      failed += 1;
      console.error(
        `[tmp-store] 无法分析 ${full}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  const result = await removeTargets(targets);
  return {
    deletedEntries: result.deletedEntries,
    deletedBytes: result.deletedBytes,
    failed: result.failed + failed,
  };
}
