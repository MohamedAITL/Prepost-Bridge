/**
 * An image re-encoded as a JPEG of at most `maxBytes` (YouTube refuses thumbnails over 2 MB): at full
 * size when lowering the quality is enough, else scaled down step by step. Smaller files pass through.
 */
export async function fitImage(file: File, maxBytes: number): Promise<File> {
  if (file.size <= maxBytes || !file.type.startsWith('image/')) return file;
  const img = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  for (let scale = Math.min(1, 3840 / Math.max(img.width, img.height)); scale > 0.01; scale *= 0.8) {
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff'; // JPEG has no transparency
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.92, 0.85, 0.75]) {
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality));
      if (blob && blob.size <= maxBytes) return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' });
    }
  }
  throw new Error(`${file.name} couldn't be made small enough.`);
}
