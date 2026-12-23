interface EncodeRequest {
  id: number;
  bitmap: ImageBitmap;
  mime: string;
  quality?: number;
  flatten: boolean;
}

self.onmessage = async (event: MessageEvent<EncodeRequest>) => {
  const { id, bitmap, mime, quality, flatten } = event.data;

  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas is not available');
    }

    if (flatten) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    ctx.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: mime, quality });
    (self as unknown as Worker).postMessage({ id, blob });
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: String(error) });
  } finally {
    bitmap.close();
  }
};
