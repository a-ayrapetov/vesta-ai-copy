// ISO file type box: major brand, minor version, then four-byte compatible brands.
// A generic mif1 header alone does not establish that this is an HEIC still.
function heicStill(head: Uint8Array, fileSize: number) {
  if (head.length < 16) return false;
  const size = new DataView(head.buffer, head.byteOffset).getUint32(0);
  const code = (i: number) => String.fromCharCode(...head.subarray(i, i + 4));
  if (code(4) !== "ftyp" || size < 16 || size % 4 !== 0 || size > fileSize) return false;
  const still = (brand: string) => brand === "heic" || brand === "heix";
  const major = code(8);
  if (major !== "mif1") return still(major);
  for (let i = 16; i < Math.min(size, head.length); i += 4) if (still(code(i))) return true;
  return false;
}

/** Draw locally while the decoder resource is alive. Never store a file URL. */
export async function drawPhoto(file: File, draw: (image: ImageBitmap | HTMLImageElement, width: number, height: number) => HTMLCanvasElement, signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason;
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch (error) {
    // A phone may omit the type or support a photo only through its image element.
    if (signal?.aborted) throw signal.reason;
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    if (signal?.aborted) throw signal.reason;
    const jpeg = head[0] === 255 && head[1] === 216 && head[2] === 255;
    const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => head[index] === byte);
    const mime = jpeg ? "image/jpeg" : png ? "image/png" : heicStill(head, file.size) ? "image/heic" : null;
    if (!mime) throw error;
    const image = new Image();
    const url = URL.createObjectURL(file.type === mime ? file : file.slice(0, file.size, mime));
    const cancel = () => image.removeAttribute("src");
    try {
      signal?.addEventListener("abort", cancel, { once: true });
      image.src = url;
      await image.decode();
      if (signal?.aborted) throw signal.reason;
      return draw(image, image.naturalWidth, image.naturalHeight);
    } catch {
      throw signal?.aborted ? signal.reason : error;
    } finally {
      signal?.removeEventListener("abort", cancel);
      URL.revokeObjectURL(url);
    }
  }
  try {
    if (signal?.aborted) throw signal.reason;
    return draw(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

// Keep browser exception details, including possible filenames, out of the dialog.
export function pickerProblem(error: unknown) {
  switch (error instanceof Error ? error.message : "") {
    case "Person out of frame":
      return "A person is cut off at the edge. Choose a photo that shows their torso, or crop the photo on your device and try again.";
    case "Photo too small":
      return "This photo is too small to pick a person. Choose a larger copy with a clear face and shoulders.";
    case "No usable outline":
    case "Incomplete outline":
      return "I couldn’t separate the people clearly. Choose a brighter photo with space between people.";
    default:
      return "I couldn't open this photo here. Try a clear JPEG or PNG.";
  }
}
