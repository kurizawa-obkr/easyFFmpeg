/**
 * 极薄的 REST 客户端：只负责 HTTP 与错误消息提取。
 */

import type {
  AppConfig,
  Job,
  Operation,
  ParamValues,
  SavedTabOptions,
  UploadResponse,
} from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function parseError(response: Response): Promise<ApiError> {
  let message = `请求失败（HTTP ${response.status}）`;
  try {
    const data = (await response.json()) as { error?: unknown };
    if (typeof data.error === 'string' && data.error) message = data.error;
  } catch {
    // 非 JSON 响应时保留通用错误。
  }
  return new ApiError(message, response.status);
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) throw await parseError(response);
  return (await response.json()) as T;
}

export function uploadFile(file: File): Promise<UploadResponse> {
  const form = new FormData();
  form.append('file', file);
  return request<UploadResponse>('/api/upload', {
    method: 'POST',
    body: form,
  });
}

/** 删除尚未处理的输入文件；204 表示成功或文件已被消费。 */
export async function deleteFile(fileId: string): Promise<void> {
  const response = await fetch(`/api/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
  if (!response.ok) throw await parseError(response);
}

export function getOperations(fileId: string): Promise<Operation[]> {
  return request<Operation[]>(`/api/operations?fileId=${encodeURIComponent(fileId)}`);
}

export function resolveOperationSchema(
  fileId: string,
  operationId: string,
  params: ParamValues,
): Promise<Operation> {
  return request<Operation>('/api/operations/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileId, operationId, params }),
  });
}

export function runJob(
  fileId: string,
  operationId: string,
  params: ParamValues,
  outputNameTemplate?: string,
): Promise<{ jobId: string }> {
  return request<{ jobId: string }>('/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileId, operationId, params, outputNameTemplate }),
  });
}

export function previewOutputName(
  fileId: string,
  operationId: string,
  params: ParamValues,
  template: string,
  signal?: AbortSignal,
): Promise<{ preview: string }> {
  return request<{ preview: string }>('/api/output-name/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileId, operationId, params, template }),
    signal,
  });
}

export function getJob(jobId: string): Promise<Job> {
  return request<Job>(`/api/jobs/${encodeURIComponent(jobId)}`);
}

export function downloadUrl(jobId: string): string {
  return `/api/jobs/${encodeURIComponent(jobId)}/download`;
}

export function getConfig(): Promise<AppConfig> {
  return request<AppConfig>('/api/config');
}

export function saveLastOptions(
  lastOptions: Partial<Record<'audio' | 'video' | 'image', SavedTabOptions>>,
): Promise<AppConfig> {
  return request<AppConfig>('/api/config/last-options', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lastOptions }),
  });
}
