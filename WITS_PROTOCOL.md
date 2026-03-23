# WITS Protocol (Project Implementation)

The gateway implements a WITS Level 0-style ASCII wire format for data exchange. It is inspired by the Wellsite Information Transfer Specification but is a specific variant used by this project and compatible systems.

## Frame Structure

A complete WITS frame:

```
&&\r\n
<record_id><value>\r\n
<record_id><value>\r\n
...\r\n
!!\r\n
```

- **Start delimiter**: `&&`
- **End delimiter**: `!!`
- **Line ending**: CRLF (`\r\n`)
- **Data lines**: `<record_id><value>` with no separator; `record_id` is exactly 4 characters, `value` is the remainder of the line

## Parsing Rules

Defined in `application/adapters/tcp_server.py`, `tcp_client.py`, and `serial_port.py`:

1. Read line-by-line (up to and including CRLF).
2. Strip CRLF from each line.
3. Skip empty lines.
4. Skip lines that start with `&&` or `!!` (control lines).
5. For other lines: `record_id = line[:4]`, `value = line[4:]`.

## Example Frame

Raw bytes:

```
&&\r\n
0101RIG01\r\n
01059.17\r\n
02301234.5\r\n
!!\r\n
```

Parsed as:

| record_id | value |
|-----------|-------|
| 0101 | RIG01 |
| 0105 | 9.17 |
| 0230 | 1234.5 |

## Sending Frames

When sending (in `accept()`), adapters build:

```python
lines = [f"{frame.record_id}{frame.value}" for frame in data]
message = f"&&{CRLF}{CRLF.join(sorted(lines))}{CRLF}!!{CRLF}".encode()
```

- Lines are sorted by `record_id+value` (TCP server/client).
- Serial port does not sort (preserves order).
- Deduplication: TCP adapters use `{f.record_id: f for f in data}.values()` so one value per record_id.

## Record ID Semantics

Record IDs are 4 characters. Common conventions (from WITS standard):

- First 2 digits: Record type (01=time-based, 02=depth-based, etc.)
- Last 2 digits: Field within the record (e.g., 0101=well ID, 0230=depth)

The gateway does not enforce WITS semantics; any 4-char string is valid.

## Relation to WITS Standard

WITS Level 0 (Intra Rig Transfer Specification) uses numeric identifiers tied to Pre-Defined Records. This implementation:

- Uses the same general idea: record ID + value, ASCII, line-based
- Uses `&&`/`!!` as frame delimiters (project-specific)
- Uses 4-char record IDs (compatible with WITS item numbering)
- Does not implement WITS Levels 1-4 (binary LIS, RP66, etc.)
