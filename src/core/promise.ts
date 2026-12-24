export function isPromiseLike<T>(val: T | Promise<T>): val is Promise<T> {
  return (
    (typeof val === "object" || typeof val === "function") &&
    val !== null &&
    "then" in val &&
    typeof (val as Promise<T>).then === "function"
  );
}
