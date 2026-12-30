/**
 * 参数求值与校验。
 *
 * 所有函数型 default / options 都在这里求值，因此 HTTP 层只暴露纯数据。
 * 校验顺序由 server.ts 保证：文件类型 → operationId → params 结构
 * → operation.validate() → buildArgs()。
 */

import type {
  BuildCtx,
  Operation,
  ParamSchema,
  PublicOperation,
  ResolvedParamSchema,
} from './types.js';

/** 解析单个默认值。 */
function resolveDefault(param: ParamSchema, ctx: BuildCtx): unknown {
  return typeof param.default === 'function'
    ? (param.default as (context: BuildCtx) => unknown)(ctx)
    : param.default;
}

/** 求值下拉框选项。 */
function resolveOptions(
  param: ParamSchema,
  params: Record<string, any>,
  ctx: BuildCtx,
) {
  if (!param.options) return undefined;
  if (typeof param.options === 'function') return param.options(params, ctx);
  return param.options;
}

/** 生成“全部参数的默认值”对象。 */
export function resolveDefaults(
  operation: Operation,
  ctx: BuildCtx,
): Record<string, any> {
  const values: Record<string, any> = {};
  for (const param of operation.params) {
    values[param.key] = resolveDefault(param, ctx);
  }
  return values;
}

/**
 * 把一个 Operation 变为可直接 JSON 序列化的结构。
 * 函数字段被彻底丢弃，只保留结构、已求值默认值与已求值选项。
 * overrides 用于前端参数变化后重新求值动态 options（不会改变 default）。
 */
export function resolveOperation(
  operation: Operation,
  ctx: BuildCtx,
  overrides: Record<string, any> = {},
): PublicOperation {
  const defaults = resolveDefaults(operation, ctx);
  const paramsForOptions = { ...defaults, ...overrides };

  const params: ResolvedParamSchema[] = operation.params.map((param) => {
    const resolved: ResolvedParamSchema = {
      key: param.key,
      label: param.label,
      type: param.type,
      default: defaults[param.key],
    };

    const options = resolveOptions(param, paramsForOptions, ctx);
    if (options) resolved.options = options.map((option) => ({ ...option }));
    if (param.min !== undefined) resolved.min = param.min;
    if (param.max !== undefined) resolved.max = param.max;
    if (param.step !== undefined) resolved.step = param.step;
    if (param.showIf) resolved.showIf = param.showIf.map((item) => ({ ...item }));
    const disabled =
      typeof param.disabled === 'function' ? param.disabled(ctx) : param.disabled;
    if (disabled) resolved.disabled = true;
    if (param.hint) resolved.hint = param.hint;

    return resolved;
  });

  return {
    id: operation.id,
    category: operation.category,
    label: operation.label,
    description: operation.description,
    accept: [...operation.accept],
    params,
    ...(operation.unavailable ? { unavailable: true } : {}),
    ...(operation.unavailableReason
      ? { unavailableReason: operation.unavailableReason }
      : {}),
    ...(operation.runningMessage ? { runningMessage: operation.runningMessage } : {}),
  };
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeType(param: ParamSchema): string {
  switch (param.type) {
    case 'select':
      return '下拉选项';
    case 'number':
      return '数字';
    case 'boolean':
      return '布尔值';
    case 'text':
      return '文本';
  }
}

/** 声明式条件显隐的机械判断（equals 支持单值或值数组）。 */
function isParamVisible(param: ParamSchema, values: Record<string, any>): boolean {
  if (!param.showIf || param.showIf.length === 0) return true;
  return param.showIf.every((condition) => {
    const expected = condition.equals;
    return Array.isArray(expected)
      ? expected.includes(values[condition.key])
      : values[condition.key] === expected;
  });
}

function invalidNumberMessage(param: ParamSchema, raw: unknown): string {
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    return `参数「${param.label}」必须是数字`;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) return `参数「${param.label}」必须是数字`;

  const integral = param.step === undefined || param.step === 1;
  if (integral && !Number.isInteger(value)) {
    return `参数「${param.label}」必须是整数`;
  }
  if (param.min !== undefined && value < param.min) {
    return `参数「${param.label}」不能小于 ${param.min}`;
  }
  if (param.max !== undefined && value > param.max) {
    return `参数「${param.label}」不能大于 ${param.max}`;
  }
  return '';
}

/**
 * 补全默认值、校验结构并返回规范化后的参数。
 * 抛出的 Error.message 就是可直接返回给用户的中文错误。
 */
export function normalizeParams(
  operation: Operation,
  rawParams: unknown,
  ctx: BuildCtx,
): Record<string, any> {
  if (rawParams !== undefined && !isPlainObject(rawParams)) {
    throw new Error('params 必须是一个对象');
  }
  const input = (rawParams ?? {}) as Record<string, any>;

  const knownKeys = new Set(operation.params.map((param) => param.key));
  for (const key of Object.keys(input)) {
    if (!knownKeys.has(key)) throw new Error(`未知参数：${key}`);
  }

  const defaults = resolveDefaults(operation, ctx);
  const result: Record<string, any> = {};

  // 第一轮：补默认值 + 基础类型校验/归一化。
  for (const param of operation.params) {
    const raw = input[param.key];
    const value = raw === undefined || raw === null ? defaults[param.key] : raw;

    switch (param.type) {
      case 'select': {
        if (typeof value !== 'string') {
          throw new Error(`参数「${param.label}」必须是${describeType(param)}的值`);
        }
        result[param.key] = value;
        break;
      }
      case 'number': {
        const message = invalidNumberMessage(param, value);
        if (message) throw new Error(message);
        result[param.key] = Number(value);
        break;
      }
      case 'boolean': {
        if (typeof value !== 'boolean') {
          throw new Error(`参数「${param.label}」必须是布尔值`);
        }
        result[param.key] = value;
        break;
      }
      case 'text': {
        if (typeof value !== 'string') {
          throw new Error(`参数「${param.label}」必须是文本`);
        }
        result[param.key] = value;
        break;
      }
    }
  }

  // 第二轮：下拉框选项可能依赖其它参数，因此用完整 result 求值后再校验。
  // 禁选项先记录而不立即抛错：很多操作（例如无兼容容器 + 未开 fallback）
  // 需要让 operation.validate() 给出更准确的业务错误文案。
  let disabledOptionError: string | null = null;

  for (const param of operation.params) {
    if (param.type !== 'select') continue;
    // 隐藏字段不参与选项校验；它可能属于别的目标格式，值会被业务层忽略。
    if (!isParamVisible(param, result)) continue;
    const options = resolveOptions(param, result, ctx) ?? [];
    const value = result[param.key] as string;
    const option = options.find((item) => item.value === value);

    if (!option) {
      const readable = options
        .filter((item) => !item.disabled)
        .map((item) => item.label)
        .join('、');
      throw new Error(
        `参数「${param.label}」的值“${value}”不受支持${readable ? `，可选值：${readable}` : ''}`,
      );
    }
    if (option.disabled && !disabledOptionError) {
      disabledOptionError = `参数「${param.label}」的值“${value}”当前不可用${option.hint ? `：${option.hint}` : ''}`;
    }
  }

  if (operation.validate) {
    const error = operation.validate(result, ctx);
    if (error) throw new Error(error);
  }

  if (disabledOptionError) throw new Error(disabledOptionError);

  return result;
}
