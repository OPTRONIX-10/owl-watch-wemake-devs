import { createLog } from './log.ts';
import { createPawMart } from './server.ts';

const port = Number(process.env.PORT ?? 3000);
const logFile = process.env.PAWMART_LOG_FILE ?? 'data/pawmart.log';
const server = createPawMart(createLog(logFile));

server.listen(port, '127.0.0.1', () => {
  console.log(`PawMart on http://127.0.0.1:${port}, logging to ${logFile}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close();
    server.closeAllConnections();
  });
}
