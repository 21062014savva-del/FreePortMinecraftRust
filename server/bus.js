/**
 * Шина событий: SSE для интерфейса + буфер логов.
 */

const LOG_BUFFER_LIMIT = 500;

/** @type {Set<import('http').ServerResponse>} */
const clients = new Set();
/** @type {Array<{t:number, level:string, line:string}>} */
const logBuffer = [];

function broadcast(event) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) {
    try {
      res.write(data);
    } catch {
      clients.delete(res);
    }
  }
}

function log(line, level = 'info') {
  const entry = { t: Date.now(), level, line: String(line) };
  logBuffer.push(entry);
  if (logBuffer.length > LOG_BUFFER_LIMIT) logBuffer.splice(0, logBuffer.length - LOG_BUFFER_LIMIT);
  broadcast({ type: 'log', ...entry });
}

function getLogs() {
  return [...logBuffer];
}

function addClient(res) {
  clients.add(res);
  res.write('retry: 2000\n\n');
}

function removeClient(res) {
  clients.delete(res);
}

module.exports = { broadcast, log, getLogs, addClient, removeClient };
