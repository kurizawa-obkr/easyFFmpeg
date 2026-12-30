/**
 * Operation 自动注册中心。
 *
 * 服务启动时递归扫描本目录下的 .ts（开发）或 .js（编译后）模块，
 * 收集导出的 Operation 对象。新增一个操作 = 新增一个文件，
 * 不需要修改本文件、server.ts 或任何前端代码。
 */

import { readdir } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Operation, OperationCategory } from '../types.js';

const VALID_CATEGORIES = new Set<OperationCategory>([
  'audio',
  'video',
  'image',
  'other',
]);

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const SCANNER_FILE = fileURLToPath(import.meta.url);

/** 递归列出待扫描模块；跳过扫描器自身、声明文件与测试文件。 */
async function findModuleFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findModuleFiles(fullPath)));
      continue;
    }
    if (!entry.isFile()) continue;
    if (fullPath === SCANNER_FILE) continue;

    const extension = extname(entry.name);
    if (extension !== '.ts' && extension !== '.js') continue;
    if (entry.name.endsWith('.d.ts')) continue;
    if (/\.(test|spec)\.(ts|js)$/.test(entry.name)) continue;
    files.push(fullPath);
  }

  return files.sort((a, b) => a.localeCompare(b));
}

/** 运行时校验模块导出是否满足 Operation 契约。 */
function isOperation(value: unknown): value is Operation {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<Operation>;

  return (
    typeof candidate.id === 'string' &&
    candidate.id.includes('.') &&
    typeof candidate.category === 'string' &&
    VALID_CATEGORIES.has(candidate.category as OperationCategory) &&
    typeof candidate.label === 'string' &&
    Array.isArray(candidate.accept) &&
    candidate.accept.length > 0 &&
    Array.isArray(candidate.params) &&
    typeof candidate.outputExt === 'function' &&
    typeof candidate.buildArgs === 'function'
  );
}

/**
 * 扫描并加载所有 Operation。
 * 一个模块可以默认导出 Operation，也可以命名导出多个。
 */
export async function loadOperations(): Promise<Operation[]> {
  const files = await findModuleFiles(THIS_DIR);
  const operations: Operation[] = [];
  const seenIds = new Set<string>();

  for (const file of files) {
    const moduleUrl = pathToFileURL(file).href;
    const module = (await import(moduleUrl)) as Record<string, unknown>;
    const candidates = [...new Set([module.default, ...Object.values(module)])];

    for (const candidate of candidates) {
      if (!isOperation(candidate)) continue;
      if (seenIds.has(candidate.id)) {
        throw new Error(`Operation ID 重复：${candidate.id}（${file}）`);
      }
      seenIds.add(candidate.id);
      operations.push(candidate);
    }
  }

  return operations;
}
