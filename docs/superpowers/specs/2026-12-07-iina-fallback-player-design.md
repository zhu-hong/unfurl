# IINA 兜底播放器页设计

状态：已实施（2026-12-07）

## 背景

应用把订阅 `.m3u` 和去广告 `.m3u8` 交给 IINA 播放。IINA 打不开时，用浏览器打开一个本地页面兜底播放。页面只负责播放，不碰应用端。

## 目标

- 全屏播放 m3u8；输入是订阅 `.m3u` 列表时解析集数，默认续播上次选中的一集，没有记录就播第一集。
- 只依赖 Video.js v10 和 hls.js，不引入 React、Tailwind 或其他 UI 框架。
- 由应用现有静态服务提供：`/player.html?url=<encoded>`，绝对地址按请求主机拼。

## 非目标

- 应用端打开浏览器或窗口的代码。
- 皮肤定制、播放列表管理、下载、弹幕。
- 分片代理；跨域由 CDN 决定。

## 决策

- 皮肤用 `video-neutral-skin`。Neutral 更轻，控制条接近传统样式，仍是 v10 现成皮肤。
- 引擎用 `<hlsjs-video>`，`preferPlayback: 'mse'`，Safari 也走 hls.js，保证行为一致。
- `.m3u` 路径才 fetch 解析；`.m3u8` 和其他地址直接按 HLS manifest 处理。多集时在 Neutral 控制条右侧挂一个 v10 `media-menu`，按钮显示本集名称，菜单和设置弹层使用同一套组件与皮肤样式；默认上次播放的条目（localStorage 按 m3u URL 存），没有记录就第一集。选集后保存并立即播放。
- 画中画用 `disablepictureinpicture`，同时在皮肤 open shadow root 注入 `media-pip-button, media-cast-button { display: none !important }`，隐藏画中画和投屏按钮，全屏按钮保留。
- 独立 `vite.player.config.ts` 构建，不加载 React、Tailwind、Router 插件；`pnpm build` 先主构建再 player 构建，player 构建用 `emptyOutDir: false`，产物是 `dist/player.html`。
- 依赖锁 10.7.0：仓库 `.npmrc` 拒绝 7 天内发布的包，10.8.0 到 12 月 12 日才可用。

## 页面行为

- 布局：html/body 100%，黑底，无滚动；播放器铺满 100dvh；没有标题和说明文字；容器焦点框设为透明，避免未播放时黑底上出现白边。
- 参数：`?url=`；缺失时只显示“缺少播放地址”。
- 语言：不用 `media-i18n`，也不懒加载语言包；启动时把 Video.js 默认的 en 文案覆盖成 zh-CN，界面固定简体中文。player 构建把 core 的 locale loader 换成空实现，避免产出其它语言的 chunk。
- 自动播放：media 带 `autoplay`，设置 source 后 `play()`，并在 `loadedmetadata` 再补一次；被浏览器拦截就保留 Neutral 的中央播放按钮，不报错。
- 选集：多于 1 集时，进度条右侧、设置按钮左侧显示本集名称；点击打开 `media-menu` 弹层，当前集打勾；切换后立即播放。
- 错误：列表加载失败显示一条可读的中文错误；播放错误用皮肤自带错误弹窗。

## 风险

- hls.js 需要清单和分片的 CORS。应用只代理清单，分片仍由浏览器直连 CDN。当前测试 CDN 返回 `Access-Control-Allow-Origin: *`；其他源可能失败，彻底解决要在应用端加分片代理。
- 皮肤内部是 shadow DOM，隐藏 PiP 和挂载选集菜单都依赖 open shadow root；升级 v10 后要回归。
- 10.7.0 与 10.8.0 的差距是 hls.js 错误文案和部分性能修复，不阻塞。

## 验证

- `pnpm format`、`pnpm typecheck`、`pnpm build` 通过。
- `curl http://127.0.0.1:12138/player.html` 返回页面；`dist/player.html` 只引用 player 的 JS/CSS，没有 React/TanStack。
- 用给定订阅 m3u 实测：12 集解析、默认第一集、从进度条右侧菜单切到第二集、刷新后续播第二集；自动播放被 Chrome 默认策略拦截时显示中央播放按钮，点击后正常播放；`media-pip-button` 和 `media-cast-button` 计算样式为 `display: none`，全屏按钮正常；播放器铺满 1440×813 视口；控件和错误文案为中文。
- 去掉 `media-i18n` 后复测：页面没有 provider，控件 aria-label 是中文，网络里没有语言包请求；player 构建产物只剩 player JS/CSS 和 0.7 KB 的 parse-vtt chunk。
- 生产产物用 `vite preview` 加载真实订阅接口复测，播放和选集正常。
