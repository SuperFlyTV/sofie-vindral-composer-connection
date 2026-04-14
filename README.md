# vindral-composer-connection

TypeScript/Node.js library for connecting to a [Vindral Composer](https://vindral.com/composer/) instance via its WebSocket API.

Designed to be used as the foundation for a [TSR (Timeline State Resolver)](https://github.com/Sofie-Automation/sofie-timeline-state-resolver) device integration and potentially useful for others in future.

## Features

- WebSocket connection to Vindral Composer's WS API
- Automatic reconnection with exponential backoff
- Typed state model mirroring Composer's `AudioMixerStrips`
- `EventEmitter`-based API, similar to `sofie-atem-connection`
- Manual subscribe/unsubscribe to Composer channels (AudioMixer, etc.)

## Installation

```bash
npm install vindral-composer-connection
# or
yarn add vindral-composer-connection
```

## Usage

```typescript
import { VindralComposer } from 'vindral-composer-connection'

const composer = new VindralComposer({
  host: '192.168.1.100',
  port: 8081,
})

composer.on('connected', () => {
  console.log('Connected to Vindral Composer')
})

composer.on('disconnected', () => {
  console.log('Disconnected from Vindral Composer')
})

composer.on('stateChanged', (state, changedPaths) => {
  console.log('State updated:', changedPaths)
  console.log('Audio strips:', state.audioMixer?.strips)
})

composer.on('error', (err) => {
  console.error('Error:', err)
})

await composer.connect()

// Subscribe to the AudioMixer channel to receive state updates
await composer.subscribeAudioMixer()

// Set a property on an audio strip by its object ID
await composer.setPropertyValue('strip-abc123', 'Volume', 0.8)

// Unsubscribe when done
await composer.unsubscribeAudioMixer()

// Disconnect
composer.disconnect()
```

## API

### `VindralComposer`

#### Constructor options

| Option | Type | Default | Description |
|---|---|---|---|
| `host` | `string` | `'localhost'` | Hostname or IP of the Composer instance |
| `port` | `number` | `8081` | WebSocket port |
| `autoReconnect` | `boolean` | `true` | Whether to automatically reconnect on disconnect |
| `reconnectInterval` | `number` | `1000` | Initial reconnect delay in ms (doubles on each attempt, capped at 30s) |

#### Methods

- `connect(): Promise<void>` — Open the WebSocket connection
- `disconnect(): void` — Close the connection and stop reconnecting
- `subscribeAudioMixer(): Promise<void>` — Subscribe to the AudioMixer channel
- `unsubscribeAudioMixer(): Promise<void>` — Unsubscribe from the AudioMixer channel
- `setPropertyValue(objectId: string, propertyName: string, value: string | number | boolean): Promise<void>` — Set a writable property on a Composer object

> **Note**: `subscribeAudioMixer()`, `unsubscribeAudioMixer()`, and `setPropertyValue()` are fire-and-forget — the returned promise resolves immediately after sending the message, before the server has processed it. There is no acknowledgement from Composer's WebSocket API.

#### Events

| Event | Payload | Description |
|---|---|---|
| `connected` | — | WebSocket connected and `Welcome` received |
| `disconnected` | — | Connection closed; state is reset to initial values (consumers should treat cached state as stale) |
| `error` | `string` | Error message |
| `stateChanged` | `VindralState, string[]` | State updated; second arg is list of changed paths |
| `info` | `string` | Informational message |
| `debug` | `string` | Debug message |

#### State (`VindralState`)

```typescript
interface VindralState {
  info: {
    composerVersion: string
    projectName: string
    composerOS: string
  }
  audioMixer: {
    strips: AudioMixerStrip[]
  } | undefined
}
```

## WebSocket API notes

Composer's WebSocket API defaults to port `8081`. You must enable it in Composer settings:

- **Desktop**: Settings → Web API → Enable WebSockets
- **Runtime**: Edit `settings.xml`:

```json
"EnableWebSockets": true,
"WebSocketsHostName": "localhost",
"WebSocketsPort": 8081
```

> **Note**: For remote connections, set `WebSocketsHostName` to the machine's IP address (not `localhost`).

## Message protocol

All messages are JSON with the shape:

```json
{ "Type": "MessageType", "Content": "string or JSON string" }
```

Key message types:
- `Subscribe` / `Unsubscribe` — Subscribe to a named channel (`AudioMixer`, `LogFile`)
- `SetPropertyValueByObjectId` — Write a property value on a Composer object
- `AudioMixerSummary` (incoming) — Full AudioMixer state (sent after subscribe and on changes)
- `Welcome` (incoming) — Sent on connect with Composer version/project info

## Development

```bash
yarn install
yarn build      # compile TypeScript
yarn test       # lint + unit tests
yarn unit       # unit tests only
yarn watch      # run tests in watch mode
```

## Reference

- [Vindral Composer WebSocket API docs](https://composer.docs.vindral.com/docs/websocket-api)
- [Vindral Composer WebSocket client (reference implementation)](https://github.com/vindral-oss/vindral-composer-ws-client)
