// Restore the exact signed centimetres from a production .delta.i16 grid.
// Vertical then horizontal prefix sums undo 00-set-up/25's two differences;
// the Int16Array supplies the same reversible signed wrapping as the packer.
export function restoreHeightDifferences(raw: Int16Array, width: number): Int16Array {
  if (!Number.isInteger(width) || width < 1 || raw.length % width !== 0) throw new Error("height differences do not match the grid width");
  for (let i = width; i < raw.length; i++) raw[i] = raw[i]! + raw[i - width]!;
  for (let row = 0; row < raw.length; row += width) for (let col = 1; col < width; col++) raw[row + col] = raw[row + col]! + raw[row + col - 1]!;
  return raw;
}
