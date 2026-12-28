import { type SetupOptions, setup } from 'core';
import { querySelector, t } from 'helper';

(() => {
  // 突出显示下拉阅读的按钮
  const buttonDom = querySelector('#bodywrap a.btn');
  if (buttonDom) {
    buttonDom.style.setProperty('background-color', '#607d8b');
    buttonDom.style.setProperty('background-image', 'none');
  }

  // 旧版：https://www.wnacg.com/photos-slist-aid-376223.html
  // 新版：https://www.wnacg.com/photos-slide-aid-376223.html
  // 条漫（条漫会默认使用这个 url，但实际和旧版一模一样，也可以加载其他漫画）：
  // https://www.wnacg.com/photos-list-aid-376223.html
  // 阅读器有多种类型，网址始终是 photos-<类型>-aid-<id> 的格式
  // <类型> 仅影响阅读器，不影响资源的加载

  if (!/\/photos-(?:slist|slide|list)-aid-\d+/u.test(location.pathname)) return;

  const getImgList: SetupOptions['getImgList'] | undefined =
    unsafeWindow.imglist
      ? () =>
          (unsafeWindow.imglist as { url: string; caption: string }[])
            .filter(
              ({ caption }) => caption !== '喜歡紳士漫畫的同學請加入收藏哦！',
            )
            .map(({ url }) => url)
      : () => {
          // 接口只给前几张的明文地址，其余由网站阅读器解密
          const imgList = unsafeWindow.reader?.getState?.().urls as
            | string[]
            | undefined;
          if (!imgList?.every(Boolean))
            throw new Error(t('site.changed_load_failed'));
          return imgList;
        };

  setup({ name: 'wnacg', getImgList });
})();
