import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		globals: false,
		coverage: {
			provider: 'v8',
			include: ['src/**'],
			exclude: ['src/**/__tests__/**', 'src/**/__mocks__/**', 'src/@types/**'],
			thresholds: {
				branches: 0,
				functions: 0,
				lines: 0,
				statements: 0,
			},
		},
	},
})
