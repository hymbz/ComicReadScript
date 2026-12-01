/**
 * 扩展「魔法引擎」翻译任务实现
 *
 * 识别与重绘都在配套浏览器扩展内完成，这里只负责把页面图片递进去、
 * 把整页译图取回来当 `translationUrl`。
 *
 * 扩展未安装 / 未启用时 {@link Local.init} 直接抛错，由上层把消息显示在图片上；
 * 扩展装了但本页面还没被授权时，第一次 `ocrRender` 会弹出**扩展自己的确认窗口**，
 * 用户点「允许」后自动加入白名单（脚本这边只负责提示，不代点、不降级到联网翻译）。
 */
import { log, t } from 'helper';

import { TranslationTask } from '../../TranslationTask';
import { localEnginePingWithRetry, localEngineRender } from './bridge';

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const { result } = reader;
      // 读到空内容要报错，否则会把空图递进引擎、错误信息变成「识别 0 行」。
      if (typeof result !== 'string' || !result.includes(',')) {
        reject(new Error('读取图片失败：base64 为空'));
        return;
      }
      resolve(result.split(',')[1] ?? '');
    };
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });

const base64ToBlobUrl = (base64: string, mime: string): string => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1)
    bytes[i] = (binary.codePointAt(i) ?? 0) & 0xff;
  return URL.createObjectURL(new Blob([bytes], { type: mime || 'image/png' }));
};

/** 本地引擎翻译任务 */
export class Local extends TranslationTask {
  /** 握手拿到的扩展版本，仅用于日志与排查 */
  version = '';

  /** 本页面是否已被扩展授权；false 表示首次翻译会弹扩展确认窗口 */
  authorized = true;

  async init() {
    this.setMessage(t('translation.tip.local_checking'));
    try {
      const pong = await localEnginePingWithRetry();
      this.version = pong.version;
      // ping 不受白名单限制，但会告诉我们「已授权 / 未授权」
      this.authorized = pong.authorized !== false;
    } catch (error) {
      // 把底层原因（超时 / 内容脚本未注入）带出来，否则所有失败都长一样。
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `${t('translation.tip.local_engine_missing')}（${reason}）`,
        { cause: error },
      );
    }
  }

  async work(blob: Blob): Promise<string> {
    // 未授权时这次调用会等用户在扩展确认窗口里点「允许」，先把话说清楚
    this.setMessage(
      t(
        this.authorized
          ? 'translation.tip.local_processing'
          : 'translation.tip.local_engine_need_auth',
      ),
    );

    const result = await localEngineRender({
      imageBase64: await blobToBase64(blob),
      mime: blob.type || 'image/png',
    });

    if (!result?.image?.base64)
      throw new Error(t('translation.tip.local_engine_failed'));

    // 能拿到结果就说明这次调用过审了
    this.authorized = true;

    log('扩展翻译完成', {
      version: this.version,
      ms: result.translation?.ms,
      render: result.render,
      lines: result.lines?.length,
      paragraphs: result.paragraphs?.length,
    });

    return base64ToBlobUrl(result.image.base64, result.image.mime);
  }
}
