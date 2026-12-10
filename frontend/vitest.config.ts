import { defineConfig } from 'vitest/config'

// 只跑纯逻辑单测：不加载 React、Tailwind 这些构建插件，也不需要 DOM。
export default defineConfig({
	test: {
		include: ['src/**/*.test.ts'],
		environment: 'node',
	},
})
