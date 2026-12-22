/** What asks the crew, or the supervisor, to stop. */
export function stopSignal(): AbortSignal {
  const stop = new AbortController();
  const abort = () => stop.abort();
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);
  if (process.channel) {
    // From the supervisor. A closed channel means it is gone, and the crew must not run on alone.
    process.on('message', (message) => {
      if (message === 'stop') abort();
    });
    process.on('disconnect', abort);
    process.channel.unref();
  }
  return stop.signal;
}
