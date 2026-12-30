/**
 * 运行时配置。
 *
 * 配置文件固定为项目根目录的 config.json，便于用户直接编辑：
 * {
 *   "debug": true,
 *   "lastOptions": { "audio": { ... } }
 * }
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type ConfigMediaType = 'audio' | 'video' | 'image';

export interface SavedTabOptions {
  operationId?: string;
  values?: Record<string, string | number | boolean>;
  outputNameTemplate?: string;
}

export interface AppConfig {
  debug: boolean;
  lastOptions: Partial<Record<ConfigMediaType, SavedTabOptions>>;
}

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_PATH = path.resolve(SERVER_ROOT, '..', 'config.json');

const MEDIA_TYPES: ConfigMediaType[] = ['audio', 'video', 'image'];

const DEFAULT_CONFIG: AppConfig = {
  debug: true,
  lastOptions: {},
};

let current: AppConfig = { ...DEFAULT_CONFIG };

function normalizeTabOptions(raw: unknown): SavedTabOptions | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const result: SavedTabOptions = {};

  if (typeof source.operationId === 'string' && source.operationId) {
    result.operationId = source.operationId;
  }
  if (typeof source.outputNameTemplate === 'string') {
    result.outputNameTemplate = source.outputNameTemplate;
  }
  if (typeof source.values === 'object' && source.values !== null && !Array.isArray(source.values)) {
    const values: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(source.values as Record<string, unknown>)) {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        values[key] = value;
      }
    }
    result.values = values;
  }
  return result;
}

function normalizeConfig(raw: unknown): AppConfig {
  const source = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  const lastOptions: AppConfig['lastOptions'] = {};
  const rawLast = source.lastOptions;
  if (typeof rawLast === 'object' && rawLast !== null && !Array.isArray(rawLast)) {
    for (const type of MEDIA_TYPES) {
      const normalized = normalizeTabOptions((rawLast as Record<string, unknown>)[type]);
      if (normalized) lastOptions[type] = normalized;
    }
  }
  return {
    debug: source.debug !== false,
    lastOptions,
  };
}

export async function loadConfig(): Promise<AppConfig> {
  try {
    const text = await readFile(CONFIG_PATH, 'utf8');
    current = normalizeConfig(JSON.parse(text));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      current = normalizeConfig(DEFAULT_CONFIG);
      await writeFile(CONFIG_PATH, `${JSON.stringify(current, null, 2)}\n`, 'utf8');
    } else {
      console.error(`[config] 读取失败，使用默认值：${CONFIG_PATH}`, error);
      current = normalizeConfig(DEFAULT_CONFIG);
    }
  }
  return current;
}

export function getConfig(): AppConfig {
  return current;
}

export async function updateLastOptions(raw: unknown): Promise<AppConfig> {
  const lastOptions: AppConfig['lastOptions'] = {};
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    for (const type of MEDIA_TYPES) {
      const normalized = normalizeTabOptions((raw as Record<string, unknown>)[type]);
      if (normalized) lastOptions[type] = normalized;
    }
  }
  current = { ...current, lastOptions };
  await writeFile(CONFIG_PATH, `${JSON.stringify(current, null, 2)}\n`, 'utf8');
  return current;
}

export function debugLog(...args: unknown[]): void {
  if (current.debug) console.log('[debug]', ...args);
}
