import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import wails from '@wailsio/runtime/plugins/vite'
import { defineConfig } from 'vite'

// https://vitejs.dev/config/
export default defineConfig({
	base: './',
	server: {
		host: '127.0.0.1',
		port: Number(process.env.WAILS_VITE_PORT) || 9245,
		strictPort: true,
	},
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url)),
		},
	},
	build: {
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: [
						{
							name: 'react',
							test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
						},
						{
							name: 'wails',
							test: /node_modules[\\/]@wailsio[\\/]/,
						},
						{
							name: 'base-ui',
							test: /node_modules[\\/]@base-ui[\\/]/,
						},
						{
							name: 'tanstack',
							test: /node_modules[\\/]@tanstack[\\/]/,
						},
						{
							name: 'vendor',
							test: /node_modules[\\/]/,
						},
					],
				},
			},
		},
	},
	plugins: [
		tanstackRouter({ target: 'react', autoCodeSplitting: true }),
		react(),
		tailwindcss(),
		wails('./bindings'),
	],
})
