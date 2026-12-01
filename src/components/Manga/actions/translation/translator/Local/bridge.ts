/**
 * 扩展「魔法引擎」通信桥
 *
 * 扩展的 content script 在隔离世界里监听 `window.postMessage`，页面侧只交换可结构化克隆的
 * 普通对象（图片走 base64）。协议见扩展仓库 `docs/API.md`，对外只有三个方法：
 *
 *   ping       探活 + 版本号 + 是否已授权（`authorized`）
 *   status     引擎状态
 *   ocrRender  整页图 → 识别 → 翻译 → 重绘 → 译图（图片进、图片出）
 *
 * `config.*` / `translate` / `ocr` / `ocrTranslate` / `warmup` 扩展都不对页面开放，
 * 所以语言、接口、API Key 只能在扩展设置页里配置，脚本这边不重复一份。
 *
 * 扩展默认是白名单模式：第一次 `ocrRender` 会弹出**扩展自己的确认窗口**，用户点「允许」后
 * 该站点被写入白名单，之后不再询问；点拒绝则这次调用失败（脚本不静默降级到联网翻译）。
 */
export type LocalEngineLine = {
  text: string;
  confidence: number;
  box: { x: number; y: number; width: number; height: number };
  rotation?: number;
  ruby?: boolean;
  translation?: string;
};

export type LocalEngineParagraph = {
  text: string;
  box: { x: number; y: number; width: number; height: number };
  vertical: boolean;
  /** 归组前的列数/行数，重绘按它统一字号 */
  columns: number;
  indexes: number[];
  translation?: string;
};

/** `ping` 的回复：`authorized` 为 false 表示首次翻译会弹扩展确认窗口 */
export type LocalEnginePing = {
  pong: boolean;
  version: string;
  authorized?: boolean;
};

/**
 * `ocrRender` 的回复。
 *
 * `translation` 只有 `ms`：服务商、目标语言、缓存命中这些属于用户配置，
 * 扩展 1.1.0 起不再回传给页面。
 */
export type LocalEngineRenderResult = {
  width: number;
  height: number;
  text: string;
  lines: LocalEngineLine[];
  paragraphs?: LocalEngineParagraph[];
  passes: { rotation: number; lines: number; ms: number }[];
  dropped: { text: string; reason: string }[];
  translation?: { ms: number };
  image: { mime: string; base64: string; width: number; height: number };
  render: {
    erased: number;
    drawn: number;
    approximate: number;
    skipped: number;
    /** 整页正文基准字号：所有段落字号都吸附到它的档位 */
    bodySize: number;
    /** 逐行诊断轨迹，仅 debug:true 时返回（外部调用方拿不到） */
    steps?: string[];
  };
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const pending = new Map<string, Pending>();
let listening = false;

const onMessage = (event: MessageEvent) => {
  const data = event.data as
    | {
        __MTE?: boolean;
        dir?: string;
        id?: string;
        ok?: boolean;
        result?: unknown;
        error?: string;
      }
    | undefined;

  if (!data || data.__MTE !== true || data.dir !== 'fromExtension') return;

  const entry = data.id ? pending.get(data.id) : undefined;
  if (!entry) return;

  pending.delete(data.id!);
  clearTimeout(entry.timer);
  if (data.ok) entry.resolve(data.result);
  else entry.reject(new Error(data.error || '扩展返回错误'));
};

const ensureListening = () => {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('message', onMessage);
};

/** 调用扩展方法；超时或扩展未安装都会 reject，上层转成用户可读的提示。 */
export const localEngineCall = <T>(
  method: string,
  payload?: unknown,
  timeoutMs = 120_000,
): Promise<T> => {
  ensureListening();

  const id = Math.random().toString(36).slice(2);
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`扩展响应超时（${method}）`));
    }, timeoutMs);

    pending.set(id, {
      resolve: (value) => resolve(value as T),
      reject,
      timer,
    });

    window.postMessage(
      { __MTE: true, dir: 'toExtension', id, method, payload },
      '*',
    );
  });
};

/** 握手：确认扩展在、引擎可用，并拿到版本号与授权状态。 */
export const localEnginePing = (timeoutMs = 8000) =>
  localEngineCall<LocalEnginePing>('ping', undefined, timeoutMs);

/**
 * 带重试的握手。
 *
 * 首次调用要经过：唤醒 MV3 service worker → 创建 offscreen document → 转回内容脚本，
 * 冷启动在慢盘上可能超过单次超时；另外用户脚本可能比扩展内容脚本先执行，第一条消息会丢。
 * 三档超时逐次放宽，总预算约 15s，比“一上手就报未检测到”靠谱。
 */
export const localEnginePingWithRetry = async (): Promise<LocalEnginePing> => {
  const timeouts = [2500, 5000, 8000];
  let lastError: unknown;
  for (let attempt = 0; attempt < timeouts.length; attempt += 1) {
    try {
      return await localEnginePing(timeouts[attempt]);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('扩展握手失败');
};

export const localEngineAvailable = async (): Promise<boolean> => {
  try {
    await localEnginePingWithRetry();
    return true;
  } catch {
    return false;
  }
};

/** 1×1 透明 PNG：只用来触发授权确认窗口，不指望它有识别结果 */
const TINY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk' +
  'YAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/**
 * 主动申请本站授权（扩展 1.1.1 起）：只弹确认窗口，不跑模型、不消耗翻译额度。
 *
 * 老版本扩展没有这个方法，会回「不允许调用 requestAccess」；这时退回用一张 1×1 的透明图
 * 触发同样的确认窗口（代价是要走一遍识别流程），然后再由调用方 `ping` 一次确认结果。
 */
export const localEngineRequestAccess = async (): Promise<boolean> => {
  try {
    const result = await localEngineCall<{ authorized?: boolean }>(
      'requestAccess',
      undefined,
      150_000,
    );
    return result?.authorized !== false;
  } catch (error) {
    const message = (error as Error)?.message ?? '';
    if (!message.includes('requestAccess')) throw error;

    // 兜底：用最小图片触发扩展的授权确认窗口
    await localEngineRender({ imageBase64: TINY_PNG, mime: 'image/png' }).catch(
      () => {},
    );
    return false;
  }
};

/**
 * 识别 + 翻译 + 重绘，返回整页译图（base64 PNG）。
 *
 * 超时给到 240s：首次调用要载入检测 + 识别两个模型（约 110MB），慢盘上单页首次可能十几秒；
 * 未授权时还要等用户在扩展确认窗口里点「允许」（扩展自己 120s 超时），所以不能给太短。
 */
export const localEngineRender = (payload: {
  imageBase64: string;
  mime: string;
  to?: string;
}) => localEngineCall<LocalEngineRenderResult>('ocrRender', payload, 240_000);
