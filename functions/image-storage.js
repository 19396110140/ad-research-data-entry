const objectPrefix = "r2:";

export function imageObjectKey(value) {
  return value?.startsWith(objectPrefix) ? value.slice(objectPrefix.length) : null;
}

export async function storeImage(bucket, dataUrl) {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) return null;
  let bytes;
  try {
    bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0));
  } catch {
    return null;
  }
  const key = `images/${crypto.randomUUID()}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: `image/${match[1]}` } });
  return objectPrefix + key;
}

export async function removeStoredImages(bucket, rows) {
  const keys = rows.map(row => imageObjectKey(row.data_url)).filter(Boolean);
  if (keys.length === 0) return;
  try {
    if (!bucket) throw new Error("Missing R2 image bucket");
    for (let start = 0; start < keys.length; start += 1000) {
      await bucket.delete(keys.slice(start, start + 1000));
    }
  } catch (error) {
    console.error("R2 cleanup failed after removing image references", keys, error);
  }
}
