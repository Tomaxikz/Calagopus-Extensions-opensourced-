export async function yieldToPage(signal?: AbortSignal) {
  await new Promise<void>((resolve) => {
    if (typeof MessageChannel === 'undefined') {
      setTimeout(resolve, 0);
      return;
    }

    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
}
