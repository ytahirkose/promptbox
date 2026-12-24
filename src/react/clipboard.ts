/** Whether pasted or dropped data has a non-empty entry of this MIME type. */
export function hasClipboardType(data: DataTransfer | null | undefined, type: string): boolean {
  if (!data) return false;
  const types = data.types;
  if (types) {
    const list = typeof types.includes === "function" ? types : Array.from(types);
    if (list.includes(type)) return true;
  }
  try {
    return (data.getData(type) ?? "").length > 0;
  } catch {
    return false;
  }
}
