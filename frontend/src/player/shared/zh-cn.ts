import { registerI18n } from '@videojs/core/i18n'
import zhCN from '@videojs/core/i18n/locales/zh-CN'

// 播放器固定简体中文：Video.js 默认语言是 en，这里把默认文案直接覆盖成中文，
// 不启用 media-i18n 提供者，也不懒加载任何语言包。
registerI18n('en', zhCN)
