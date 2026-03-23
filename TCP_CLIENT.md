# TCP Client Connector

WITS adapter that connects to a remote TCP server and exchanges WITS frames.

## Role

- **Source**: Reads WITS lines from remote server; parses and shares via `share()`
- **Sink**: Receives DataFrames from other members; encodes as WITS frames and sends to server

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `host` | str | (required) | Remote host |
| `port` | int | (required) | Remote port |
| `output_buffer_ms` | float | 0.1 | Interval (ms) between write loop iterations |

## Wire Format

Same as TCP Server. See [WITS Protocol](WITS_PROTOCOL.md).

## Behavior

- Connects with 5-second timeout
- Retry: tenacity exponential backoff (min 4s, max 10s) on `Exception`
- Reconnects on `ConnectionError` or `AttributeError` (no initial connection)
- Waits for mappings before reading; if none, sleeps 1s
- Skips `&&`/`!!` lines when reading
- Sends sorted, deduplicated WITS frames when accepting data

## Implementation Notes

- Forwarder loop and writer loop run as background tasks
- Main loop blocks on readline until termination
- Connection refused and timeout re-raise to trigger retry
