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

describe('VindralComposer HTTP connector methods', () => {
	beforeEach(() => {
		vi.mocked(VindralSocket).mockClear()
		mockFetch = vi.fn().mockRejectedValue(new Error('fetch not configured for this test'))
		vi.stubGlobal('fetch', mockFetch)
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	describe('triggerConnector', () => {
		it('throws when not connected', async () => {
			const composer = new VindralComposer()
			getMockSocket()
			await expect(composer.triggerConnector('my-connector')).rejects.toThrow('not connected')
		})

		it('makes a request to the correct URL with the name param', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true } as Response)

			await composer.triggerConnector('my-connector')

			const url = mockFetch.mock.calls[0][0] as URL
			expect(url.toString()).toBe('http://localhost:44433/api/connector/trigger?name=my-connector')
		})

		it('appends extra params to the URL', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true } as Response)

			await composer.triggerConnector('my-connector', { foo: 'bar', baz: 'qux' })

			const url = mockFetch.mock.calls[0][0] as URL
			expect(url.searchParams.get('name')).toBe('my-connector')
			expect(url.searchParams.get('foo')).toBe('bar')
			expect(url.searchParams.get('baz')).toBe('qux')
		})

		it('throws on non-ok HTTP response', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: false, status: 500, text: async () => '' } as unknown as Response)

			await expect(composer.triggerConnector('my-connector')).rejects.toThrow('HTTP 500')
		})
	})

	describe('triggerConnectorByValue', () => {
		it('throws when not connected', async () => {
			const composer = new VindralComposer()
			getMockSocket()
			await expect(composer.triggerConnectorByValue('42')).rejects.toThrow('not connected')
		})

		it('makes a request to the correct URL with the value param', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true } as Response)

			await composer.triggerConnectorByValue('42')

			const url = mockFetch.mock.calls[0][0] as URL
			expect(url.toString()).toBe('http://localhost:44433/api/connector/trigger?value=42')
		})

		it('appends extra params to the URL', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true } as Response)

			await composer.triggerConnectorByValue('42', { scene: 'intro' })

			const url = mockFetch.mock.calls[0][0] as URL
			expect(url.searchParams.get('value')).toBe('42')
			expect(url.searchParams.get('scene')).toBe('intro')
		})
	})

	describe('listConnectors', () => {
		it('throws when not connected', async () => {
			const composer = new VindralComposer()
			getMockSocket()
			await expect(composer.listConnectors()).rejects.toThrow('not connected')
		})

		it('fetches the correct URL and returns parsed JSON', async () => {
			const { composer } = await connectComposer(mockFetch)
			const connectors = [{ Id: 'c1', Name: 'Scene A', IsActive: false, InvokeCount: 0, Description: '' }]
			mockFetch.mockResolvedValue({
				ok: true,
				json: async () => connectors,
			} as unknown as Response)

			const result = await composer.listConnectors()

			expect(mockFetch.mock.calls[0][0]).toBe('http://localhost:44433/api/connector/list')
			expect(result).toEqual(connectors)
		})

		it('throws on non-ok HTTP response', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: false, status: 403, text: async () => '' } as unknown as Response)

			await expect(composer.listConnectors()).rejects.toThrow('HTTP 403')
		})
	})
})
