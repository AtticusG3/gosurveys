# TCP Server Connector

WITS adapter that listens for TCP connections and exchanges WITS frames with multiple clients.

## Role

- **Source**: Accepts WITS lines from connected clients; parses and shares via `share()`
- **Sink**: Receives DataFrames from other members; encodes as WITS frames and broadcasts to all connected clients

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `port` | int | (required) | Port to listen on |
| `output_buffer_ms` | float | 0.1 | Interval (ms) between write loop iterations |

## Wire Format

Uses the standard WITS frame format. See [WITS Protocol](WITS_PROTOCOL.md).

- **Receive**: Line-based; `record_id = line[:4]`, `value = line[4:]`; skips `&&`/`!!` lines
- **Send**: `&&\r\n` + sorted `record_id+value` lines + `!!\r\n`; deduplicates by record_id

## Behavior

- Binds to `0.0.0.0` (all interfaces)
- Accepts multiple clients; each connection is added to `_writers`
- Broadcasts outgoing frames to all connected clients
- On client disconnect (empty line): removes writer, closes connection
- On termination: closes all writers, then the server

## Implementation Notes

- Forwarder loop: every 0.1s, shares accumulated input to mappings
- Writer loop: every `output_buffer_ms`, sends one queued frame to all clients
- Lines are sorted before sending (TCP server and client both use `sorted(lines)`)
