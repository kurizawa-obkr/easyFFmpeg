/**
 * Express API 服务。
 *
 * 路由顺序与校验顺序：
 *   上传/文件类型 → operationId → params 结构 → operation.validate()
 *   → outputExt/buildArgs → 入队。
 *
 * 所有 ffmpeg 调用都只接收 argv 数组，不经过 shell。
 */

import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, mkdir, stat, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import express from 'express';
import multer from 'multer';
import { FFMPEG_BINARY, FFPROBE_BINARY, resolveOperationBinary } from './binaries.js';
import { CONFIG_PATH, debugLog, getConfig, loadConfig, updateLastOptions } from './config.js';
import { JobManager } from './jobs.js';
import type { JobPostProcess } from './jobs.js';
import {
  MUSICKEY_UNAVAILABLE_REASON,
  MusicKeyError,
  decryptEncryptedAudio,
  encryptedAudioSuffix,
  encryptedOutputBaseName,
  musicKeyStatus,
} from './music-key.js';
import { loadOperations } from './operations/index.js';
import {
  defaultOutputNameTemplate,
  renderOutputName,
} from './output-name.js';
import { ProbeError, probeMedia } from './probe.js';
import { purgeTmpDir, resolveTmpDir, sweepTmpDir } from './tmp-store.js';
import type { MediaInfo, Operation } from './types.js';
import { normalizeParams, resolveOperation } from './validation.js';
import { waifu2xStatus } from './waifu2x.js';
import { trimWhiteBorder } from './white-border.js';

const PORT = Number(process.env.PORT ?? 6767);
const HOST = process.env.HOST ?? '127.0.0.1';
// src/ 与编译后的 dist/ 都在 server/ 下一层，据此定位 server/tmp，
// 不依赖用户从哪个目录启动 node。验收/调试可用 EASYFFMPEG_TMP_DIR 隔离临时目录。
const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP_DIR = resolveTmpDir(SERVER_ROOT);
const CLIENT_DIST = path.resolve(SERVER_ROOT, '..', 'client', 'dist');
const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;
const MAX_OUTPUT_NAME_TEMPLATE_LENGTH = 200;
/** 已上传但未处理文件的保留时长；超过后由定时器清理。 */
const UPLOAD_TTL_MS = 2 * 60 * 60 * 1000;
/** 重启/异常退出遗留的孤儿临时条目最长存活时间。 */
const ORPHAN_MAX_AGE_MS = 60 * 60 * 1000;
/** 上传 TTL 与孤儿扫描的检查间隔。 */
const TMP_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

interface FileRecord {
  id: string;
  inputPath: string;
  filename: string;
  /** 输出文件名回退用的基名；加密文件会去掉完整加密后缀。 */
  outputBaseName: string;
  ext: string;
  sizeBytes: number;
  media: MediaInfo;
  /** 首次请求时生成的 96px PNG 缩略图。 */
  thumbnail?: Buffer;
  /** 原始加密后缀，例如 .ncm / .kgm.flac；普通文件为 undefined。 */
  encryptedSource?: string;
  createdAt: number;
}

type AsyncRoute = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

function asyncRoute(handler: AsyncRoute): RequestHandler {
  return (req, res, next) => {
    void handler(req, res, next).catch(next);
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 尽可能修复 multipart 文件名在旧浏览器/库中的 latin1 编码。 */
function normalizeFilename(raw: string): string {
  const base = path.basename(raw.replace(/\\/g, '/'));
  if (!/[\u0080-\u00ff]/.test(base)) return base;
  const decoded = Buffer.from(base, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? base : decoded;
}

/** 从输入图片/视频帧/音频封面生成 96px PNG 缩略图。 */
function extractThumbnail(inputPath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      FFMPEG_BINARY.path,
      [
        '-v',
        'error',
        '-i',
        inputPath,
        '-map',
        '0:v:0',
        '-frames:v',
        '1',
        '-vf',
        'scale=96:96:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1',
        '-f',
        'image2pipe',
        '-vcodec',
        'png',
        'pipe:1',
      ],
      { windowsHide: true },
    );
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 && chunks.length > 0) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(new Error(stderr || `ffmpeg exited with ${code}`));
      }
    });
  });
}

/** 解析并限制用户提交的输出文件名模板。undefined 表示使用默认模板。 */
function parseOutputNameTemplate(
  raw: unknown,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== 'string') {
    return { ok: false, error: 'outputNameTemplate 必须是字符串' };
  }
  if (raw.length > MAX_OUTPUT_NAME_TEMPLATE_LENGTH) {
    return {
      ok: false,
      error: `输出文件名模板不能超过 ${MAX_OUTPUT_NAME_TEMPLATE_LENGTH} 个字符`,
    };
  }
  return { ok: true, value: raw };
}

function formatMiB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

/** 删除临时文件，忽略不存在的错误。 */
async function unlinkQuietly(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error(`[files] 删除失败 ${filePath}:`, error);
    }
  }
}

/** 操作声明的运行依赖是否满足；不可用时返回可直接展示的中文原因。 */
function operationUnavailableReason(operation: {
  unavailable?: boolean;
  unavailableReason?: string;
  binary?: string;
}): string | null {
  if (operation.unavailable) {
    return operation.unavailableReason ?? '该操作当前不可用';
  }

  try {
    const binary = resolveOperationBinary(operation.binary);
    if (!binary.available) {
      return operation.unavailableReason ?? `缺少运行依赖：${binary.name}`;
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }

  return null;
}

/** 操作是否适用于当前文件；加密专用操作只对解密来源可用。 */
function operationApplies(operation: Operation, record: FileRecord): boolean {
  if (!operation.accept.includes(record.ext)) return false;
  if (operation.requiresEncryptedSource && !record.encryptedSource) return false;
  return true;
}

/** 机械校验 Operation 返回的 argv；不做任何 shell 拼接。 */
function validateProcessArgs(
  args: unknown,
  expectedOutputPath: string,
  label: string,
): string[] {
  if (
    !Array.isArray(args) ||
    args.length === 0 ||
    args.some((arg) => typeof arg !== 'string')
  ) {
    throw new Error(`${label}返回了非法的进程参数`);
  }
  if (args[args.length - 1] !== expectedOutputPath) {
    throw new Error(`${label}参数必须以输出路径结尾`);
  }
  return args as string[];
}

export async function startServer(): Promise<void> {
  await mkdir(TMP_DIR, { recursive: true });
  await loadConfig();
  // 启动时自动扫描 src/operations/**/*.ts，无需手工注册。
  const operations = await loadOperations();
  if (operations.length === 0) {
    throw new Error('没有发现任何 Operation，请检查 src/operations 目录');
  }
  const operationById = new Map(operations.map((operation) => [operation.id, operation]));
  const allowedExtensions = new Set(
    operations.flatMap((operation) => operation.accept.map((ext) => ext.toLowerCase())),
  );

  /** 上传响应和 GET /api/operations 共用的操作解析。 */
  const resolveApplicableOperations = (record: FileRecord) => {
    const ctx = { input: record.media };
    return operations
      .filter((operation) => operationApplies(operation, record))
      .sort(
        (a, b) =>
          Number(Boolean(b.requiresEncryptedSource)) -
          Number(Boolean(a.requiresEncryptedSource)),
      )
      .map((operation) => resolveOperation(operation, ctx));
  };

  const files = new Map<string, FileRecord>();

  // 作业结束且该 fileId 没有其它排队/运行作业时，删除输入文件。
  const jobs = new JobManager({
    onFileIdle: async (fileId) => {
      const record = files.get(fileId);
      if (!record) return;
      files.delete(fileId);
      await unlinkQuietly(record.inputPath);
    },
  });

  /** 删除超过 UPLOAD_TTL_MS 且没有活动作业的已上传文件。 */
  const cleanupExpiredUploads = async (): Promise<void> => {
    const deadline = Date.now() - UPLOAD_TTL_MS;
    for (const [fileId, record] of files) {
      if (record.createdAt > deadline) continue;
      if (jobs.hasActiveJobsForFile(fileId)) continue;
      files.delete(fileId);
      await unlinkQuietly(record.inputPath);
    }
  };

  /** 删除重启/异常退出遗留的孤儿临时条目（含 MusicKey 工作目录等子目录）。 */
  const sweepOrphanTmpEntries = async (): Promise<void> => {
    const keep = jobs.getActivePaths();
    for (const record of files.values()) keep.add(path.resolve(record.inputPath));
    const result = await sweepTmpDir({ dir: TMP_DIR, maxAgeMs: ORPHAN_MAX_AGE_MS, keep });
    if (result.deletedEntries > 0 || result.failed > 0) {
      console.log(
        `[server] 临时目录清理：删除 ${result.deletedEntries} 项，释放 ${formatMiB(result.deletedBytes)}，失败 ${result.failed}`,
      );
    }
  };

  // 上传 TTL 与孤儿扫描共用定时器；unref 避免阻止进程退出。
  const tmpCleanupTimer = setInterval(() => {
    void (async () => {
      await cleanupExpiredUploads();
      await sweepOrphanTmpEntries();
    })().catch((error) => {
      console.error('[server] 临时目录定时清理失败:', error);
    });
  }, TMP_CLEANUP_INTERVAL_MS);
  tmpCleanupTimer.unref();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const storage = multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, TMP_DIR),
    // 临时文件名完全随机，不信任用户文件名。
    filename: (_req, file, callback) => {
      const ext = path.extname(normalizeFilename(file.originalname)).toLowerCase();
      callback(null, `${randomUUID()}${ext}`);
    },
  });

  const upload = multer({
    storage,
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  app.get('/api/config', (_req, res) => {
    res.json(getConfig());
  });

  app.put(
    '/api/config/last-options',
    asyncRoute(async (req, res) => {
      if (!isPlainObject(req.body) || !isPlainObject(req.body.lastOptions)) {
        res.status(400).json({ error: 'lastOptions 必须是对象' });
        return;
      }
      const config = await updateLastOptions(req.body.lastOptions);
      debugLog('保存上次选项', config.lastOptions);
      res.json(config);
    }),
  );

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      operations: operations.map((operation) => operation.id),
      waifu2x: waifu2xStatus(),
      musicKey: musicKeyStatus(),
    });
  });

  /**
   * 上传即 ffprobe。扩展名不受任何 Operation 支持、或探测失败，
   * 都删除临时文件并返回 400。
   */
  app.post(
    '/api/upload',
    upload.single('file'),
    asyncRoute(async (req, res) => {
      const uploaded = req.file;
      if (!uploaded) {
        res.status(400).json({ error: '请选择要上传的文件（字段名 file）' });
        return;
      }

      const filename = normalizeFilename(uploaded.originalname);
      const ext = path.extname(filename).toLowerCase();
      const encryptedSuffix = encryptedAudioSuffix(filename);

      if (!encryptedSuffix && (!ext || !allowedExtensions.has(ext))) {
        await unlinkQuietly(uploaded.path);
        res.status(400).json({
          error: ext
            ? `不支持的文件类型：${ext}`
            : '文件缺少扩展名，无法判断类型',
        });
        return;
      }

      let inputPath = uploaded.path;
      let recordExt = ext;
      let encryptedSource: string | undefined;

      try {
        if (encryptedSuffix) {
          if (!musicKeyStatus().available) {
            await unlinkQuietly(uploaded.path);
            res.status(400).json({
              error: MUSICKEY_UNAVAILABLE_REASON ?? 'MusicKey-CLI 不可用',
            });
            return;
          }

          const decrypted = await decryptEncryptedAudio(
            uploaded.path,
            filename,
            TMP_DIR,
          );
          await unlinkQuietly(uploaded.path);
          inputPath = decrypted.path;
          recordExt = decrypted.ext;
          encryptedSource = encryptedSuffix;
        }

        const media = await probeMedia(inputPath);
        const stats = await stat(inputPath);
        const fileId = randomUUID();

        const record: FileRecord = {
          id: fileId,
          inputPath,
          filename,
          outputBaseName: encryptedSuffix
            ? encryptedOutputBaseName(filename)
            : path.basename(filename, path.extname(filename)),
          ext: recordExt,
          sizeBytes: stats.size,
          media,
          encryptedSource,
          createdAt: Date.now(),
        };
        files.set(fileId, record);
        const resolvedOperations = resolveApplicableOperations(record);

        debugLog('上传完成', {
          fileId,
          filename,
          mediaType: media.mediaType,
          format: media.formatName,
          size: stats.size,
          operations: resolvedOperations.map((item) => item.id),
        });

        res.json({
          fileId,
          filename,
          size: stats.size,
          media,
          operations: resolvedOperations,
        });
      } catch (error) {
        await unlinkQuietly(inputPath);
        if (inputPath !== uploaded.path) await unlinkQuietly(uploaded.path);
        if (error instanceof MusicKeyError) {
          console.error(`[upload] MusicKey 解密失败: ${error.message}`, error.detail ?? '');
          res.status(400).json({
            error: error.detail
              ? `${error.message}：${error.detail}`
              : error.message,
          });
          return;
        }
        if (error instanceof ProbeError) {
          console.error(`[upload] ffprobe 失败: ${error.message}`, error.detail ?? '');
          const message =
            error.message.includes('未找到 ffprobe')
              ? error.message
              : encryptedSuffix
                ? '解密成功，但无法识别解密后的音频文件'
                : '无法识别该文件，请确认它是有效的音视频或图片文件';
          res.status(400).json({ error: message });
          return;
        }
        throw error;
      }
    }),
  );

  /**
   * 输入图片缩略图 / 音视频封面。
   * 没有可提取画面时返回 404，前端回退到默认文件类型图标。
   */
  app.get(
    '/api/files/:fileId/thumbnail',
    asyncRoute(async (req, res) => {
      const fileId = String(req.params.fileId ?? '');
      const record = files.get(fileId);
      if (!record) {
        res.status(404).end();
        return;
      }
      if (!record.thumbnail) {
        try {
          record.thumbnail = await extractThumbnail(record.inputPath);
        } catch {
          res.status(404).end();
          return;
        }
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(record.thumbnail);
    }),
  );

  /**
   * 手动丢弃尚未处理的输入文件。
   * 前端逐个移除文件时调用；已消费的文件返回 204，便于幂等清理。
   */
  app.delete(
    '/api/files/:fileId',
    asyncRoute(async (req, res) => {
      const fileId = String(req.params.fileId ?? '');
      const record = files.get(fileId);
      if (!record) {
        res.status(204).end();
        return;
      }
      if (jobs.hasActiveJobsForFile(fileId)) {
        res.status(409).json({ error: '该文件仍有排队或运行中的作业，暂时不能删除' });
        return;
      }

      files.delete(fileId);
      await unlinkQuietly(record.inputPath);
      res.status(204).end();
    }),
  );

  /**
   * 返回按该源文件求值后的 schema。
   * 函数型 default/options 已在此变成纯数据；前端不执行任何业务函数。
   */
  app.get(
    '/api/operations',
    asyncRoute(async (req, res) => {
      const fileId = typeof req.query.fileId === 'string' ? req.query.fileId : '';
      if (!fileId) {
        res.status(400).json({ error: '缺少 fileId' });
        return;
      }

      const record = files.get(fileId);
      if (!record) {
        res.status(404).json({ error: '文件不存在或已过期，请重新上传' });
        return;
      }

      const applicable = resolveApplicableOperations(record);
      debugLog('可用操作', {
        fileId,
        operations: applicable.map((operation) => operation.id),
      });
      res.json(applicable);
    }),
  );

  /**
   * 参数变化后重新求值动态 options。
   * 仅重算 schema 选项，不做业务校验；真正的提交仍走 POST /api/run。
   */
  app.post(
    '/api/operations/resolve',
    asyncRoute(async (req, res) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: '请求体必须是 JSON 对象' });
        return;
      }

      const fileId = typeof req.body.fileId === 'string' ? req.body.fileId : '';
      const record = files.get(fileId);
      if (!record) {
        res.status(400).json({ error: 'fileId 无效或文件已过期，请重新上传' });
        return;
      }

      const operationId =
        typeof req.body.operationId === 'string' ? req.body.operationId : '';
      const operation = operationById.get(operationId);
      if (!operation) {
        res.status(400).json({ error: `未知操作：${operationId || '(空)'}` });
        return;
      }
      if (!operationApplies(operation, record)) {
        res.status(400).json({
          error: `操作「${operation.label}」不支持 ${record.ext} 文件`,
        });
        return;
      }

      const unavailable = operationUnavailableReason(operation);
      if (unavailable) {
        res.status(400).json({ error: `操作「${operation.label}」当前不可用：${unavailable}` });
        return;
      }

      const overrides = isPlainObject(req.body.params) ? req.body.params : {};
      res.json(
        resolveOperation(operation, { input: record.media }, overrides),
      );
    }),
  );

  /**
   * 输出文件名预览。模板与目标格式都会影响最终名称，
   * 所以由服务端统一渲染，前端只展示结果。
   */
  app.post(
    '/api/output-name/preview',
    asyncRoute(async (req, res) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: '请求体必须是 JSON 对象' });
        return;
      }

      const fileId = typeof req.body.fileId === 'string' ? req.body.fileId : '';
      const record = files.get(fileId);
      if (!record) {
        res.status(400).json({ error: 'fileId 无效或文件已过期，请重新上传' });
        return;
      }

      const operationId =
        typeof req.body.operationId === 'string' ? req.body.operationId : '';
      const operation = operationById.get(operationId);
      if (!operation) {
        res.status(400).json({ error: `未知操作：${operationId || '(空)'}` });
        return;
      }
      if (!operationApplies(operation, record)) {
        res.status(400).json({
          error: `操作「${operation.label}」不支持 ${record.ext} 文件`,
        });
        return;
      }

      const unavailable = operationUnavailableReason(operation);
      if (unavailable) {
        res.status(400).json({ error: `操作「${operation.label}」当前不可用：${unavailable}` });
        return;
      }

      const parsedTemplate = parseOutputNameTemplate(req.body.template);
      if (!parsedTemplate.ok) {
        res.status(400).json({ error: parsedTemplate.error });
        return;
      }

      const ctx = { input: record.media };
      try {
        const params = normalizeParams(operation, req.body.params, ctx);
        const outputExt = operation.outputExt(params, ctx).toLowerCase();
        if (!/^\.[a-z0-9]{1,10}$/.test(outputExt)) {
          throw new Error(`操作返回了非法的输出扩展名：${outputExt}`);
        }

        const preview = renderOutputName(
          parsedTemplate.value ?? defaultOutputNameTemplate(record.media.mediaType),
          record.media,
          record.outputBaseName,
          outputExt,
        );
        res.json({ preview });
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : '无法生成文件名预览',
        });
      }
    }),
  );

  /** 校验并生成 argv，然后入队。 */
  app.post(
    '/api/run',
    asyncRoute(async (req, res) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: '请求体必须是 JSON 对象' });
        return;
      }

      const fileId = typeof req.body.fileId === 'string' ? req.body.fileId : '';
      const record = files.get(fileId);
      if (!record) {
        res.status(400).json({ error: 'fileId 无效或文件已过期，请重新上传' });
        return;
      }

      const operationId =
        typeof req.body.operationId === 'string' ? req.body.operationId : '';
      if (!operationId) {
        res.status(400).json({ error: '缺少 operationId' });
        return;
      }

      const operation = operationById.get(operationId);
      if (!operation) {
        res.status(400).json({ error: `未知操作：${operationId}` });
        return;
      }

      // 文件类型 → 当前操作是否接受。
      if (!operationApplies(operation, record)) {
        res.status(400).json({
          error: `操作「${operation.label}」不支持 ${record.ext} 文件`,
        });
        return;
      }

      const unavailable = operationUnavailableReason(operation);
      if (unavailable) {
        res.status(400).json({ error: `操作「${operation.label}」当前不可用：${unavailable}` });
        return;
      }

      const parsedTemplate = parseOutputNameTemplate(req.body.outputNameTemplate);
      if (!parsedTemplate.ok) {
        res.status(400).json({ error: parsedTemplate.error });
        return;
      }

      const ctx = { input: record.media };
      let params: Record<string, any>;
      try {
        // 补全默认值 + params 结构 + 枚举/范围 + operation.validate()。
        params = normalizeParams(operation, req.body.params, ctx);
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : '参数校验失败',
        });
        return;
      }

      let outputExt: string;
      let cleanupPath: string | undefined;
      let effectiveInputPath = record.inputPath;
      let effectiveMedia = record.media;
      try {
        if (
          operation.id === 'image.upscale' &&
          params.trimWhiteBorder === true &&
          record.media.image &&
          !record.media.image.animated
        ) {
          try {
            const trimmed = await trimWhiteBorder(
              record.inputPath,
              TMP_DIR,
              record.media.image,
            );
            if (trimmed) {
              effectiveInputPath = trimmed.path;
              effectiveMedia = { ...record.media, image: trimmed.image };
              cleanupPath = trimmed.path;
              debugLog('去白边完成', {
                fileId,
                width: trimmed.image.width,
                height: trimmed.image.height,
              });
            }
          } catch (trimError) {
            debugLog(
              '去白边失败，回退原图',
              trimError instanceof Error ? trimError.message : trimError,
            );
          }
        }
        const runCtx = { input: effectiveMedia };

        outputExt = operation.outputExt(params, runCtx).toLowerCase();
        if (!/^\.[a-z0-9]{1,10}$/.test(outputExt)) {
          throw new Error(`操作返回了非法的输出扩展名：${outputExt}`);
        }

        const outputPath = path.join(TMP_DIR, `${randomUUID()}${outputExt}`);
        const postProcess = operation.postProcess;
        const needsPostProcess = postProcess
          ? (postProcess.needed?.(params, runCtx) ?? true)
          : false;

        let intermediatePath: string | undefined;
        let primaryOutputPath = outputPath;
        if (needsPostProcess) {
          if (!postProcess) throw new Error('操作缺少第二阶段定义');
          const intermediateExt = postProcess.intermediateExt.toLowerCase();
          if (!/^\.[a-z0-9]{1,10}$/.test(intermediateExt)) {
            throw new Error(`操作返回了非法的中间文件扩展名：${intermediateExt}`);
          }
          intermediatePath = path.join(TMP_DIR, `${randomUUID()}${intermediateExt}`);
          primaryOutputPath = intermediatePath;
        }

        // 第一阶段：ffmpeg 或外部 AI；有第二阶段时写无损中间文件。
        const args = validateProcessArgs(
          operation.buildArgs(effectiveInputPath, primaryOutputPath, params, runCtx),
          primaryOutputPath,
          '第一阶段',
        );

        const binary = resolveOperationBinary(operation.binary);
        if (!binary.available) {
          throw new Error(`缺少运行依赖：${binary.name}`);
        }

        let postJob: JobPostProcess | undefined;
        if (needsPostProcess && postProcess && intermediatePath) {
          // 第二阶段：默认 ffmpeg，负责精确 scale 与最终编码。
          const postArgs = validateProcessArgs(
            postProcess.buildArgs(intermediatePath, outputPath, params, runCtx),
            outputPath,
            '第二阶段',
          );
          const postBinary = resolveOperationBinary(postProcess.binary);
          if (!postBinary.available) {
            throw new Error(`缺少第二阶段运行依赖：${postBinary.name}`);
          }
          postJob = {
            binaryPath: postBinary.path,
            binaryName: postBinary.indeterminate ? postBinary.name : 'FFmpeg',
            args: postArgs,
            intermediatePath,
          };
        }

        const outputName = renderOutputName(
          parsedTemplate.value ?? defaultOutputNameTemplate(record.media.mediaType),
          record.media,
          record.outputBaseName,
          outputExt,
        );
        const jobId = jobs.enqueue({
          fileId,
          operationId: operation.id,
          lane: record.media.mediaType,
          inputPath: effectiveInputPath,
          outputPath,
          outputName,
          args,
          durationSec: record.media.durationSec,
          binaryPath: binary.path,
          binaryName: binary.indeterminate ? binary.name : 'FFmpeg',
          postProcess: postJob,
          cleanupPath,
          indeterminate: binary.indeterminate,
          runningMessage: operation.runningMessage,
        });

        debugLog('作业入队', {
          jobId,
          fileId,
          operationId: operation.id,
          outputName,
          args,
          postArgs: postJob?.args,
        });

        res.json({ jobId });
      } catch (error) {
        if (cleanupPath) await unlinkQuietly(cleanupPath);
        res.status(400).json({
          error: error instanceof Error ? error.message : '无法生成处理命令',
        });
      }
    }),
  );

  /** 轮询作业状态。 */
  app.get('/api/jobs/:jobId', (req, res) => {
    const job = jobs.getPublic(String(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: '作业不存在或已过期' });
      return;
    }
    res.json(job);
  });

  /** 下载输出文件。 */
  app.get(
    '/api/jobs/:jobId/download',
    asyncRoute(async (req, res) => {
      const job = jobs.getRecord(String(req.params.jobId));
      if (!job) {
        res.status(404).json({ error: '作业不存在或输出已过期' });
        return;
      }
      if (job.status !== 'done') {
        res.status(409).json({ error: '作业尚未完成' });
        return;
      }

      try {
        await access(job.outputPath);
      } catch {
        res.status(410).json({ error: '输出文件已过期或已被清理' });
        return;
      }

      res.download(job.outputPath, job.outputName, (error) => {
        if (!error) return;
        if (!res.headersSent) {
          res.status(500).json({ error: '下载输出文件失败' });
        }
      });
    }),
  );

  // 未命中的 API 路由统一返回 JSON，避免落到 SPA fallback。
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: '接口不存在' });
  });

  // 如果已构建前端，则由同一个 Express 服务托管（npm run build 后可用）。
  const clientDist = CLIENT_DIST;
  if (existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // 统一错误处理。
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof multer.MulterError) {
      const message =
        error.code === 'LIMIT_FILE_SIZE'
          ? `文件过大，最大允许 ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB`
          : `上传失败：${error.message}`;
      res.status(400).json({ error: message });
      return;
    }

    if (
      error instanceof SyntaxError &&
      'status' in error &&
      (error as { status?: number }).status === 400
    ) {
      res.status(400).json({ error: '请求体不是合法的 JSON' });
      return;
    }

    console.error('[server] 未处理错误:', error);
    res.status(500).json({ error: '服务器内部错误' });
  });

  await new Promise<void>((resolve, reject) => {
    const server = app.listen(PORT, HOST, () => {
      void (async () => {
        // 端口绑定成功才清空：避免端口冲突的新进程删掉旧实例正在使用的文件。
        try {
          const purged = await purgeTmpDir(TMP_DIR);
          if (purged.deletedEntries > 0 || purged.failed > 0) {
            console.log(
              `[server] 启动清理临时目录：删除 ${purged.deletedEntries} 项，释放 ${formatMiB(purged.deletedBytes)}，失败 ${purged.failed}`,
            );
          }
        } catch (error) {
          console.error('[server] 启动清理临时目录失败:', error);
        }
        console.log(`[server] http://${HOST}:${PORT}`);
        console.log(`[server] 已注册 ${operations.length} 个操作：${operations.map((op) => op.id).join(', ')}`);
        console.log(`[server] ffmpeg: ${FFMPEG_BINARY.path} (${FFMPEG_BINARY.source})`);
        console.log(`[server] ffprobe: ${FFPROBE_BINARY.path} (${FFPROBE_BINARY.source})`);
        const waifu2x = waifu2xStatus();
        console.log(
          `[server] waifu2x: ${waifu2x.available ? waifu2x.binary : '不可用'} (${waifu2x.source})`,
        );
        if (!waifu2x.available) console.log(`[server] waifu2x 原因：${waifu2x.reason}`);
        const musicKey = musicKeyStatus();
        console.log(
          `[server] MusicKey: ${musicKey.available ? musicKey.path : '不可用'} (${musicKey.source})`,
        );
        if (!musicKey.available) {
          console.log(`[server] MusicKey 原因：${MUSICKEY_UNAVAILABLE_REASON}`);
        }
        console.log(`[server] 临时目录：${TMP_DIR}`);
        console.log(`[server] 配置文件：${CONFIG_PATH} (debug=${getConfig().debug})`);
        resolve();
      })().catch(reject);
    });
    server.on('error', reject);
  });
}

/** 直接 `node server.js` / `tsx server.ts` 启动；作为模块被 launch.mjs 导入时不自动启动。 */
function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const current = path.resolve(fileURLToPath(import.meta.url));
  const invoked = path.resolve(entry);
  return process.platform === 'win32'
    ? current.toLowerCase() === invoked.toLowerCase()
    : current === invoked;
}

if (isDirectExecution()) {
  startServer().catch((error) => {
    console.error('[server] 启动失败:', error);
    process.exitCode = 1;
  });
}
