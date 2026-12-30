/**
 * 进程内作业表与按媒体类型分 lane 的 FIFO 队列。
 *
 * 不引入数据库/消息队列：Map + lane 队列足够支撑单实例原型。
 * - 音频/视频/图片各一条 lane，同一 lane 串行、不同 lane 并行；
 * - 输入文件在作业结束、且没有同 fileId 的排队/运行作业后回调清理；
 * - 输出文件保留 30 分钟，由定时器清理。
 */

import { randomUUID } from 'node:crypto';
import { stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { JobStatus, MediaType, PublicJob } from './types.js';
import { debugLog } from './config.js';
import { ProcessError, runProcess } from './runner.js';

const DEFAULT_OUTPUT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_CLEANUP_INTERVAL_MS = 60 * 1000;

/** 删除单个临时文件；不存在时静默。 */
async function unlinkJobFile(filePath: string, context: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error(`[jobs] ${context}:`, error);
    }
  }
}

export interface JobPostProcess {
  binaryPath: string;
  binaryName: string;
  args: string[];
  /** 第一阶段输出；第二阶段结束后清理。 */
  intermediatePath: string;
}

export interface JobInput {
  fileId: string;
  operationId: string;
  /** 音频/视频/图片各自一条 lane；不同 lane 可并发，同一 lane 串行。 */
  lane: MediaType;
  inputPath: string;
  outputPath: string;
  outputName: string;
  args: string[];
  durationSec: number;
  /** 实际 spawn 的 binary 路径。 */
  binaryPath: string;
  /** 错误文案中的工具名，例如 FFmpeg。 */
  binaryName: string;
  /** 需要两阶段处理时提供（例如 waifu2x → FFmpeg 精确缩放/JPEG 编码）。 */
  postProcess?: JobPostProcess;
  /** 作业结束后删除的临时输入文件（例如去白边后的裁剪图）。 */
  cleanupPath?: string;
  /** 无法解析百分比的外部进程使用不确定进度条。 */
  indeterminate?: boolean;
  runningMessage?: string;
}

export interface JobRecord extends JobInput {
  id: string;
  status: JobStatus;
  progress: number;
  error?: string;
  stderrTail?: string;
  outputSizeBytes?: number;
  createdAt: number;
  finishedAt?: number;
}

export interface JobManagerOptions {
  /** 当某个 fileId 已无排队/运行中的作业时调用，用于删除输入文件。 */
  onFileIdle: (fileId: string) => void | Promise<void>;
  outputTtlMs?: number;
  cleanupIntervalMs?: number;
}

interface JobLane {
  queue: string[];
  running: boolean;
}

export class JobManager {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly lanes = new Map<MediaType, JobLane>();
  private readonly outputTtlMs: number;
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(private readonly options: JobManagerOptions) {
    this.outputTtlMs = options.outputTtlMs ?? DEFAULT_OUTPUT_TTL_MS;
    this.cleanupTimer = setInterval(
      () => void this.cleanupExpiredOutputs(),
      options.cleanupIntervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS,
    );
    this.cleanupTimer.unref();
  }

  private lane(id: MediaType): JobLane {
    let lane = this.lanes.get(id);
    if (!lane) {
      lane = { queue: [], running: false };
      this.lanes.set(id, lane);
    }
    return lane;
  }

  /** 入队并立即返回 jobId。 */
  enqueue(input: JobInput): string {
    const id = randomUUID();
    const job: JobRecord = {
      ...input,
      id,
      status: 'queued',
      progress: 0,
      createdAt: Date.now(),
    };
    this.jobs.set(id, job);
    this.lane(input.lane).queue.push(id);
    this.pump(input.lane);
    return id;
  }

  /** HTTP 层可见的作业状态；隐藏本地路径等内部字段。 */
  getPublic(id: string): PublicJob | undefined {
    const job = this.jobs.get(id);
    if (!job) return undefined;

    const result: PublicJob = {
      status: job.status,
      progress: job.progress,
    };
    if (job.indeterminate) result.indeterminate = true;
    if (job.runningMessage) result.runningMessage = job.runningMessage;
    if (job.error) result.error = job.error;
    if (job.status === 'done') {
      result.outputName = job.outputName;
      if (job.outputSizeBytes !== undefined) {
        result.outputSizeBytes = job.outputSizeBytes;
      }
    }
    return result;
  }

  /** 下载路由使用；返回内部记录。 */
  getRecord(id: string): JobRecord | undefined {
    return this.jobs.get(id);
  }

  /** 某个文件是否还有尚未结束的作业。 */
  hasActiveJobsForFile(fileId: string): boolean {
    for (const job of this.jobs.values()) {
      if (job.fileId === fileId && (job.status === 'queued' || job.status === 'running')) {
        return true;
      }
    }
    return false;
  }

  /**
   * 排队/运行中的作业仍会读写的全部临时路径。
   * 临时目录清扫据此保护活动文件与中间产物，不依赖 mtime。
   */
  getActivePaths(): Set<string> {
    const paths = new Set<string>();
    for (const job of this.jobs.values()) {
      if (job.status !== 'queued' && job.status !== 'running') continue;
      paths.add(path.resolve(job.inputPath));
      paths.add(path.resolve(job.outputPath));
      if (job.cleanupPath) paths.add(path.resolve(job.cleanupPath));
      if (job.postProcess) paths.add(path.resolve(job.postProcess.intermediatePath));
    }
    return paths;
  }

  /** 每条 lane 一个消费者；不同媒体类型可并行，同一 lane 内串行。 */
  private pump(laneId: MediaType): void {
    const lane = this.lane(laneId);
    if (lane.running) return;

    const nextId = lane.queue.shift();
    if (!nextId) return;

    const job = this.jobs.get(nextId);
    if (!job) {
      this.pump(laneId);
      return;
    }

    lane.running = true;
    job.status = 'running';
    job.progress = 0;

    void this.execute(job, laneId);
  }

  private async execute(job: JobRecord, laneId: MediaType): Promise<void> {
    try {
      const primary = await runProcess({
        binary: job.binaryPath,
        displayName: job.binaryName,
        args: job.args,
        durationSec: job.durationSec,
        parseProgress: !job.indeterminate,
        onProgress: (percent) => {
          if (!job.indeterminate) job.progress = percent;
        },
      });

      let stderrTail = primary.stderrTail;
      if (job.postProcess) {
        const post = await runProcess({
          binary: job.postProcess.binaryPath,
          displayName: job.postProcess.binaryName,
          args: job.postProcess.args,
          parseProgress: false,
        });
        stderrTail = [stderrTail, post.stderrTail].filter(Boolean).join('\n');
      }

      job.status = 'done';
      job.progress = 100;
      job.stderrTail = stderrTail;
      try {
        job.outputSizeBytes = (await stat(job.outputPath)).size;
      } catch {
        // 输出大小只用于展示；stat 失败不影响任务成功。
      }
      debugLog('作业完成', {
        jobId: job.id,
        operationId: job.operationId,
        outputName: job.outputName,
        outputSizeBytes: job.outputSizeBytes,
      });
    } catch (error) {
      job.status = 'error';
      if (error instanceof ProcessError) {
        job.stderrTail = error.tail;
        job.error = error.tail || error.message;
      } else {
        job.error = error instanceof Error ? error.message : String(error);
      }
      debugLog('作业失败', {
        jobId: job.id,
        operationId: job.operationId,
        error: job.error,
      });
      // 失败时可能留下半个输出文件，立即清掉，避免被误下载。
      await unlinkJobFile(job.outputPath, `清理失败输出失败 ${job.id}`);
    } finally {
      if (job.cleanupPath) {
        await unlinkJobFile(job.cleanupPath, `清理临时输入失败 ${job.id}`);
      }
      if (job.postProcess) {
        await unlinkJobFile(
          job.postProcess.intermediatePath,
          `清理中间文件失败 ${job.id}`,
        );
      }

      job.finishedAt = Date.now();
      this.lane(laneId).running = false;

      // 输入文件可能被同一 fileId 的多个作业共用，最后一个结束才清理。
      if (!this.hasActiveJobsForFile(job.fileId)) {
        try {
          await this.options.onFileIdle(job.fileId);
        } catch (error) {
          console.error('[jobs] 清理输入文件失败:', error);
        }
      }

      this.pump(laneId);
    }
  }

  /** 删除超过 TTL 的输出文件，并移除作业记录。 */
  private async cleanupExpiredOutputs(): Promise<void> {
    const deadline = Date.now() - this.outputTtlMs;

    for (const [id, job] of this.jobs) {
      if (!job.finishedAt || job.finishedAt > deadline) continue;

      try {
        await unlink(job.outputPath);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT') {
          console.error(`[jobs] 清理过期输出失败 ${id}:`, error);
          continue;
        }
      }
      this.jobs.delete(id);
    }
  }

  /** 进程退出时释放定时器（主要便于测试）。 */
  close(): void {
    clearInterval(this.cleanupTimer);
  }
}
