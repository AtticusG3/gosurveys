// Package ingest implements causal telemetry cleaning for CSV replay and live WITS.
// Hybrid LKG: ops channels forward-fill until TTL; survey/RT attitude channels stay sparse.
package ingest
