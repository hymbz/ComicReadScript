/**
 * 本地引擎翻译选项
 *
 * 目标语言、原文语言、翻译接口都在配套扩展自己的设置页里维护，
 * 这里不再重复一份，避免两处配置打架。
 */
export type LocalOptions = Record<string, never>;

export const localDefaultOptions = (): LocalOptions => ({});
