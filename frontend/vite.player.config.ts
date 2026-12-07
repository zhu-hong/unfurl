import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

// 页面固定简体中文，不需要 Video.js 的按需语言包。把 core 的 locale loader
// 换成空实现，构建时就不会产出其它语言的 chunk；UI 文案来自 zh-cn.ts 的静态覆盖。
function stripVideojsLocaleLoaders(): Plugin {
	const virtualId = '\0videojs-i18n-without-locales'

	return {
		name: 'videojs-i18n-without-locales',
		enforce: 'pre',
		resolveId(id) {
			if (id.endsWith('/core/i18n/load-locale.js')) return virtualId
			return null
		},
		load(id) {
			if (id === virtualId) {
				return 'export async function loadLocale() { return undefined }'
			}
			return null
		},
	}
}

// 播放器页单独构建：不加载 React、Tailwind、Router 插件，产物只包含播放器代码。
// 这里不能用 hls.js 的 light 构建：它去掉了 MPEG-TS 的 HEVC/AC-3 支持，
// 而播放器要播 H.265 直播，必须用完整版。
export default defineConfig({
	base: './',
	plugins: [stripVideojsLocaleLoaders()],
	input: {
		player: fileURLToPath(new URL('./player.html', import.meta.url)),
	},
	build: {
		outDir: 'dist',
		// 主页面先构建，这里只追加 player.html 及其资源，不能清空 dist。
		emptyOutDir: false,
		// hls.js 单文件就超过 500 KB，拆成 vendor chunk 后按实际体积放宽阈值。
		chunkSizeWarningLimit: 700,
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: [
						{ name: 'hls', test: /node_modules[\\/]hls\.js[\\/]/ },
						{ name: 'videojs', test: /node_modules[\\/]@videojs[\\/]/ },
					],
				},
			},
		},
	},
})
