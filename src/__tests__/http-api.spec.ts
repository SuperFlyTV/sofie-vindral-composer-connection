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

describe('VindralComposer expanded HTTP API', () => {
	beforeEach(() => {
		vi.mocked(VindralSocket).mockClear()
		mockFetch = vi.fn().mockRejectedValue(new Error('fetch not configured for this test'))
		vi.stubGlobal('fetch', mockFetch)
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('new HTTP methods still enforce connected state', async () => {
		const composer = new VindralComposer()
		getMockSocket()
		await expect(composer.getCapabilities()).rejects.toThrow('not connected')
	})

	it('new HTTP methods still enforce enabled HTTP port', async () => {
		const composer = new VindralComposer({ httpPort: 0 })
		await expect(composer.getCapabilities()).rejects.toThrow('HTTP API is disabled (httpPort is 0)')
	})

	describe('JSON endpoints without query params', () => {
		const cases: Array<{ method: string; path: string }> = [
			{ method: 'listEndpoints', path: '/api/endpoints' },
			{ method: 'getCapabilities', path: '/api/capabilities' },
			{ method: 'listDiscoveredInstances', path: '/api/discovery/instances' },
			{ method: 'getStatistics', path: '/api/getstatistics' },
			{ method: 'getTargetStatistics', path: '/api/targets/getstatistics' },
			{ method: 'getLastErrors', path: '/api/lasterror/get' },
			{ method: 'getAlarms', path: '/api/alarms/get' },
			{ method: 'clearAlarms', path: '/api/alarms/clear' },
			{ method: 'getSystemInfo', path: '/api/systeminfo/get' },
			{ method: 'getInputStatus', path: '/api/inputs/get/status' },
			{ method: 'getSrtInputStatus', path: '/api/inputs/get/srt' },
			{ method: 'getTargetStatus', path: '/api/targets/get/status' },
			{ method: 'getSrtTargetStatus', path: '/api/targets/get/srt' },
			{ method: 'getRtmpTargetStatus', path: '/api/targets/get/rtmp' },
			{ method: 'getSettings', path: '/api/settings/get' },
			{ method: 'getSettingsJson', path: '/api/settings/getjson' },
			{ method: 'getLicenseInfo', path: '/api/license/get' },
			{ method: 'validateLicense', path: '/api/license/validate' },
			{ method: 'listWebSocketClients', path: '/api/websocket/clients' },
			{ method: 'getWebSocketSubscribers', path: '/api/websocket/subscribers' },
		]

		for (const testCase of cases) {
			it(`${testCase.method} fetches ${testCase.path}`, async () => {
				const { composer } = await connectComposer(mockFetch)
				mockFetch.mockResolvedValue({
					ok: true,
					json: async () => ({ ok: true, method: testCase.method }),
				} as Response)

				const invoker = composer as unknown as Record<string, () => Promise<unknown>>
				const result = await invoker[testCase.method]()
				const requestUrl = mockFetch.mock.calls[0][0] as URL

				expect(requestUrl.toString()).toBe(`http://localhost:44433${testCase.path}`)
				expect(result).toEqual({ ok: true, method: testCase.method })
			})
		}
	})

	describe('void endpoints without query params', () => {
		const cases: Array<{ method: string; path: string }> = [
			{ method: 'startComposer', path: '/api/start' },
			{ method: 'stopComposer', path: '/api/stop' },
			{ method: 'exitComposer', path: '/api/exit' },
			{ method: 'loadLatestProjectVersion', path: '/api/project/loadlatestversion' },
			{ method: 'setAutotestCompleted', path: '/api/autotest/setcompleted' },
			{ method: 'triggerDebugWarning', path: '/api/debug/warning' },
			{ method: 'triggerDebugError', path: '/api/debug/error' },
			{ method: 'triggerDebugFatal', path: '/api/debug/fatal' },
			{ method: 'triggerDebugGlobalException', path: '/api/debug/globalexception' },
			{ method: 'setCongestiveState', path: '/api/tests/setcongestive' },
		]

		for (const testCase of cases) {
			it(`${testCase.method} fetches ${testCase.path}`, async () => {
				const { composer } = await connectComposer(mockFetch)
				mockFetch.mockResolvedValue({ ok: true } as Response)

				const invoker = composer as unknown as Record<string, () => Promise<void>>
				await invoker[testCase.method]()
				const requestUrl = mockFetch.mock.calls[0][0] as URL

				expect(requestUrl.toString()).toBe(`http://localhost:44433${testCase.path}`)
			})
		}
	})

	it('setAutotestDuration sends duration', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true } as Response)

		await composer.setAutotestDuration(12)

		const url = mockFetch.mock.calls[0][0] as URL
		expect(url.toString()).toBe('http://localhost:44433/api/autotest/setduration?duration=12')
	})

	it('getAutotestDuration parses numeric response', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true, text: async () => '123' } as Response)

		const result = await composer.getAutotestDuration()
		const requestUrl = mockFetch.mock.calls[0][0] as URL

		expect(requestUrl.toString()).toBe('http://localhost:44433/api/autotest/getduration')
		expect(result).toBe(123)
	})

	it('batch helpers map to command subpaths', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true } as Response)

		await composer.showBatchLayer('FrontCam', { scene: 'Main', comparison: 'CONTAINS' })
		let url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/batch/showlayer')
		expect(url.searchParams.get('batch')).toBe('FrontCam')
		expect(url.searchParams.get('scene')).toBe('Main')
		expect(url.searchParams.get('comparison')).toBe('CONTAINS')

		mockFetch.mockClear()
		await composer.hideBatchLayer('FrontCam')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/batch/hidelayer')

		mockFetch.mockClear()
		await composer.showBatchLayerSolo('FrontCam')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/batch/showlayersolo')
	})

	it('project/file endpoints include optional path params when present', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true, json: async () => [] } as Response)

		await composer.saveProject('/tmp/file.prj')
		let url = mockFetch.mock.calls[0][0] as URL
		expect(url.searchParams.get('path')).toBe('/tmp/file.prj')

		mockFetch.mockClear()
		await composer.listProjectFiles('sub')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/files/project')
		expect(url.searchParams.get('path')).toBe('sub')

		mockFetch.mockClear()
		await composer.listMediaFiles('clips')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/files/media')

		mockFetch.mockClear()
		await composer.listVideoFiles('prog')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/files/video')

		mockFetch.mockClear()
		await composer.listImageFiles('stills')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/files/images')
	})

	it('object selector endpoints require at least one selector', async () => {
		const { composer } = await connectComposer(mockFetch)
		await expect(composer.getObjectProperties({})).rejects.toThrow(
			'one of target, targetName, targetType is required'
		)
		await expect(composer.setProperty({ property: 'Mute', value: true })).rejects.toThrow(
			'one of target, targetName, targetType is required'
		)
		await expect(composer.invokeCommand({}, 'Play')).rejects.toThrow(
			'one of target, targetName, targetType is required'
		)
		await expect(composer.getProperty({ property: 'Mute' })).rejects.toThrow(
			'one of target, targetName, targetType is required'
		)
	})

	it('object selector query params are serialized correctly', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) } as Response)

		await composer.getObjectProperties({ targetName: 'MyObject' })
		let url = mockFetch.mock.calls[0][0] as URL
		expect(url.searchParams.get('targetname')).toBe('MyObject')

		mockFetch.mockClear()
		mockFetch.mockResolvedValue({ ok: true } as Response)
		await composer.setProperty({ targetType: 'Scene', property: 'Active', value: true })
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.searchParams.get('targettype')).toBe('Scene')
		expect(url.searchParams.get('property')).toBe('Active')
		expect(url.searchParams.get('value')).toBe('true')

		mockFetch.mockClear()
		await composer.invokeCommand({ target: 'guid-1' }, 'Start')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.searchParams.get('target')).toBe('guid-1')
		expect(url.searchParams.get('command')).toBe('Start')
	})

	it('getProperty returns text by default and JSON when requested', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true, text: async () => '42' } as Response)

		const textValue = await composer.getProperty({ targetName: 'ObjectA', property: 'MyProperty' })
		expect(textValue).toBe('42')

		mockFetch.mockClear()
		mockFetch.mockResolvedValue({ ok: true, json: async () => ({ Value: 42 }) } as Response)

		const jsonValue = await composer.getProperty({ targetName: 'ObjectA', property: 'MyProperty', format: 'json' })
		expect(jsonValue).toEqual({ Value: 42 })
	})

	it('settings and project property setters serialize primitive values', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true } as Response)

		await composer.setSetting('EnableWebApi', true)
		let url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/settings/set')
		expect(url.searchParams.get('value')).toBe('true')

		mockFetch.mockClear()
		await composer.setProjectProperty('UseOptimizedRenderer', false)
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/project/setproperty')
		expect(url.searchParams.get('value')).toBe('false')
	})

	it('scene and target endpoints use required query parameters', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) } as Response)

		await composer.executeTargetCommand('Main', 'TargetA', 'Reconnect')
		let url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/target/executecommand')
		expect(url.searchParams.get('scene')).toBe('Main')
		expect(url.searchParams.get('target')).toBe('TargetA')
		expect(url.searchParams.get('command')).toBe('Reconnect')

		mockFetch.mockClear()
		await composer.getSceneAudioLevelLastSecond('Main')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/scene/audio/getaudiolevellastsecond')
		expect(url.searchParams.get('scene')).toBe('Main')

		mockFetch.mockClear()
		mockFetch.mockResolvedValue({ ok: true } as Response)
		await composer.setSceneRenderDisabled('Main', true)
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/scene/disablerender')
		expect(url.searchParams.get('target')).toBe('Main')
		expect(url.searchParams.get('value')).toBe('true')
	})

	it('image and media endpoints preserve response objects for binary/stream use cases', async () => {
		const { composer } = await connectComposer(mockFetch)
		const response = { ok: true } as Response
		mockFetch.mockResolvedValue(response)

		const image = await composer.getImage({ scene: 'Main', quality: 70, width: 1920, height: 1080 })
		let url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/image/get')
		expect(url.searchParams.get('scene')).toBe('Main')
		expect(url.searchParams.get('quality')).toBe('70')
		expect(url.searchParams.get('width')).toBe('1920')
		expect(url.searchParams.get('height')).toBe('1080')
		expect(image).toBe(response)

		mockFetch.mockClear()
		mockFetch.mockResolvedValue(response)
		const stream = await composer.streamImage({ scene: 'Main', fps: 5 })
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/image/stream')
		expect(url.searchParams.get('fps')).toBe('5')
		expect(stream).toBe(response)

		mockFetch.mockClear()
		mockFetch.mockResolvedValue(response)
		const face = await composer.getFaceDetectImage('guid-face')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/facedetect/getimage')
		expect(url.searchParams.get('target')).toBe('guid-face')
		expect(face).toBe(response)
	})

	it('image checksum and metadata/cuepoint endpoints serialize query correctly', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) } as Response)

		await composer.getImageChecksum('Main')
		let url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/image/checksum')
		expect(url.searchParams.get('scene')).toBe('Main')

		mockFetch.mockClear()
		await composer.compareOrStoreImageChecksum('baseline', 'Main')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/image/checksum/compareorstore')
		expect(url.searchParams.get('step')).toBe('baseline')

		mockFetch.mockClear()
		mockFetch.mockResolvedValue({ ok: true } as Response)
		await composer.sendMetadata('target-guid', 'hello')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/metadata/send')
		expect(url.searchParams.get('targetid')).toBe('target-guid')
		expect(url.searchParams.get('message')).toBe('hello')

		mockFetch.mockClear()
		mockFetch.mockResolvedValue({ ok: true, json: async () => ({ cuepoints: [] }) } as Response)
		await composer.getCuePoints({ targetName: 'Cav1' })
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/cavgetcuepoints')
		expect(url.searchParams.get('targetname')).toBe('Cav1')

		mockFetch.mockClear()
		mockFetch.mockResolvedValue({ ok: true } as Response)
		await composer.jumpToCuePoint({ targetName: 'Cav1' }, 'CP-1')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/cavjumptocuepoint')
		expect(url.searchParams.get('cuepointid')).toBe('CP-1')
	})

	it('websocket disconnect methods serialize optional reason', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true } as Response)

		await composer.disconnectWebSocketClient('10.0.0.5', 'maintenance')
		let url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/websocket/disconnect')
		expect(url.searchParams.get('ip')).toBe('10.0.0.5')
		expect(url.searchParams.get('reason')).toBe('maintenance')

		mockFetch.mockClear()
		await composer.disconnectAllWebSocketClients('maintenance')
		url = mockFetch.mock.calls[0][0] as URL
		expect(url.pathname).toBe('/api/websocket/disconnectall')
		expect(url.searchParams.get('reason')).toBe('maintenance')
	})

	describe('API key authentication', () => {
		it('sends apikey header when apiKey option is set', async () => {
			const { composer } = await connectComposer(mockFetch, { apiKey: 'my-secret' })
			mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) } as Response)

			await composer.getCapabilities()

			const [, init] = mockFetch.mock.calls[0] as [URL, RequestInit]
			expect((init.headers as Record<string, string>)['apikey']).toBe('my-secret')
		})

		it('does not send apikey header when apiKey option is absent', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) } as Response)

			await composer.getCapabilities()

			const [, init] = mockFetch.mock.calls[0] as [URL, RequestInit]
			expect((init.headers as Record<string, string>)['apikey']).toBeUndefined()
		})

		it('does not send apikey header when apiKey option is empty string', async () => {
			const { composer } = await connectComposer(mockFetch, { apiKey: '' })
			mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) } as Response)

			await composer.getCapabilities()

			const [, init] = mockFetch.mock.calls[0] as [URL, RequestInit]
			expect((init.headers as Record<string, string>)['apikey']).toBeUndefined()
		})

		it('never appends apikey to the URL query string', async () => {
			const { composer } = await connectComposer(mockFetch, { apiKey: 'my-secret' })
			mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) } as Response)

			await composer.getCapabilities()

			const [url] = mockFetch.mock.calls[0] as [URL]
			expect(url.search).toBe('')
		})
	})

	it('HTML/text endpoints return text content', async () => {
		const { composer } = await connectComposer(mockFetch)
		mockFetch.mockResolvedValue({ ok: true, text: async () => '<html>ok</html>' } as Response)

		const preview = await composer.getImagePreviewHtml()
		expect(preview).toBe('<html>ok</html>')

		mockFetch.mockClear()
		mockFetch.mockResolvedValue({ ok: true, text: async () => '<report />' } as Response)
		const report = await composer.getPerformanceReportHtml()
		expect(report).toBe('<report />')

		mockFetch.mockClear()
		mockFetch.mockResolvedValue({ ok: true, text: async () => '<project />' } as Response)
		const xml = await composer.getProjectXml()
		expect(xml).toBe('<project />')
	})
})
