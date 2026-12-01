/**
 * 扩展「魔法引擎」设置界面
 *
 * 只显示引擎状态并提供安装 / 授权入口；目标语言、原文语言、翻译接口、API Key 都在扩展自己的
 * 设置页里，脚本这边不重复一份，避免两处配置打架。
 */
import { t } from 'helper';
import { type Component, Show, createSignal, onMount } from 'solid-js';

import { SettingsItem } from '../../../../components/SettingsItem';
import classes from '../../../../index.module.css';
import { localEnginePingWithRetry, localEngineRequestAccess } from './bridge';

/** 扩展的发布页：没装扩展的人从这里装 */
const INSTALL_URL =
  'https://github.com/Dokidoki-Mahoshojo/maho-engine/releases';

type EngineState = 'checking' | 'ready' | 'need-auth' | 'missing';

/** 魔法引擎设置组件 */
export const localSettings: Component = () => {
  const [state, setState] = createSignal<EngineState>('checking');
  const [version, setVersion] = createSignal('');
  const [asking, setAsking] = createSignal(false);

  const check = async () => {
    setState('checking');
    try {
      const pong = await localEnginePingWithRetry();
      setVersion(pong.version);
      setState(pong.authorized === false ? 'need-auth' : 'ready');
    } catch {
      setState('missing');
    }
  };

  /** 申请本站授权：扩展会弹出自己的确认窗口，用户点允许后本站进白名单 */
  const authorize = async () => {
    setAsking(true);
    try {
      await localEngineRequestAccess();
    } catch {
      // 用户拒绝 / 关窗 / 超时：都当成没授权，交给下面重新探测把真实状态显示出来
    } finally {
      setAsking(false);
      await check();
    }
  };

  const status = () => {
    switch (state()) {
      case 'ready':
        return t('translation.tip.local_engine_ready', { version: version() });
      case 'need-auth':
        return t('translation.tip.local_engine_need_auth');
      case 'missing':
        return t('translation.tip.local_engine_missing');
      default:
        return t('translation.tip.local_checking');
    }
  };

  /** 只在需要用户动手时才解释，正常就绪时不占地方 */
  const hint = () => {
    if (state() === 'missing')
      return t('translation.tip.local_engine_hint_missing');
    if (state() === 'need-auth')
      return t('translation.tip.local_engine_hint_need_auth');
  };

  onMount(() => void check());

  return (
    <>
      <SettingsItem
        class={classes.LocalEngineItem}
        name={t('setting.translation.options.local_engine')}
      >
        <span class={classes.LocalEngineStatus} data-state={state()}>
          {status()}
        </span>
      </SettingsItem>

      <div class={classes.LocalEngineActions}>
        <button
          class={classes.LocalEngineAction}
          type="button"
          on:click={() => void check()}
        >
          {t('translation.tip.local_engine_recheck')}
        </button>

        <Show when={state() === 'need-auth' || asking()}>
          <button
            class={classes.LocalEngineAction}
            type="button"
            disabled={asking()}
            on:click={() => void authorize()}
          >
            {asking()
              ? t('translation.tip.local_engine_authorizing')
              : t('translation.tip.local_engine_authorize')}
          </button>
        </Show>

        <a
          class={classes.LocalEngineAction}
          href={INSTALL_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('translation.tip.local_engine_install')}
        </a>
      </div>

      <Show when={hint()}>
        {(text) => <p class={classes.LocalEngineHint}>{text()}</p>}
      </Show>
    </>
  );
};
