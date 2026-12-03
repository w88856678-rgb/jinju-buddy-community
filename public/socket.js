export function connect(path, receive, status = () => {}) {
  let ws,
    timer,
    retries = 0,
    stopped = false;
  const open = () => {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + path);
    ws.onopen = () => {
      retries = 0;
      status(true);
    };
    ws.onmessage = (e) => {
      try {
        receive(JSON.parse(e.data));
      } catch (e) {
        console.error(e.message);
      }
    };
    ws.onclose = () => {
      status(false);
      if (!stopped) timer = setTimeout(open, Math.min(5000, 400 * 2 ** Math.min(4, retries++)));
    };
  };
  open();
  addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      stopped = true;
      clearTimeout(timer);
      ws?.close();
    }
  });
  return (data) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
  };
}
