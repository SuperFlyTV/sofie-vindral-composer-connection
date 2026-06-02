import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { VindralComposer } from '../connection.js'
import { VindralSocket } from '../lib/socket.js'
import { connectComposer, getMockSocket } from './helpers.js'

vi.mock('../lib/socket', () => {
	const MockVindralSocket = vi.fn().mockImplementation(function () {
		const ee = new EventEmitter()
		return {
			on: ee.on.bind(ee),
			off: ee.off.bind(ee),
			emit: ee.emit.bind(ee),
			connect: vi.fn(),
			send: vi.fn(),
			destroy: vi.fn(),
			reconnect: vi.fn(),
			status: 0,
		}
	})
	return { VindralSocket: MockVindralSocket, VindralSocketStatus: { CLOSED: 0, CONNECTING: 1, CONNECTED: 2 } }
})

let mockFetch: ReturnType<typeof vi.fn>

describe('VindralComposer scenes & layers', () => {
	beforeEach(() => {
		vi.mocked(VindralSocket).mockClear()
		mockFetch = vi.fn().mockRejectedValue(new Error('fetch not configured for this test'))
		vi.stubGlobal('fetch', mockFetch)
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	describe('setLayerSource', () => {
		it('throws when not connected', async () => {
			const composer = new VindralComposer()
			getMockSocket()
			await expect(composer.setLayerSource('MyScene', 'MyLayer', 'MyInput')).rejects.toThrow('not connected')
		})

		it('makes a request to the correct URL with scene, layer and source params', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true } as Response)

			await composer.setLayerSource('MyScene', 'MyLayer', 'MyInput')

			const url = mockFetch.mock.calls[0][0] as URL
			expect(url.toString()).toBe(
				'http://localhost:44433/api/layer/setsource?scene=MyScene&layer=MyLayer&source=MyInput'
			)
		})

		it('throws on non-ok HTTP response', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: false, status: 500, text: async () => '' } as unknown as Response)

			await expect(composer.setLayerSource('MyScene', 'MyLayer', 'MyInput')).rejects.toThrow('HTTP 500')
		})
	})
})
