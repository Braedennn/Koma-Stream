// A connection that drops before the answer arrives (a stale keep-alive socket,
// a network blip) usually works on the next try. A timeout is not repeated:
// the viewer has already waited it out.
export async function retry(run, waits = [300, 1000]) {
  for (const wait of waits) {
    try { return await run(); }
    catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') throw error;
      await new Promise(resolve => setTimeout(resolve, wait));
    }
  }
  return run();
}
