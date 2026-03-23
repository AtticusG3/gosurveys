interface Props {
  witsConnected: boolean;
  lastTimestamp: string;
  messages: string[];
}

export function StatusPanel({ witsConnected, lastTimestamp, messages }: Props): JSX.Element {
  return (
    <section className="panel">
      <h2>Status</h2>
      <div>WITS: {witsConnected ? "connected" : "disconnected"}</div>
      <div>Last row timestamp: {lastTimestamp || "n/a"}</div>
      <div className="error-log">
        {messages.length === 0 ? "No errors." : messages.map((m, i) => <div key={`${i}-${m}`}>{m}</div>)}
      </div>
    </section>
  );
}
