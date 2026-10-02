const UNITS: [number, string][] = [
  [1e12, "T"],
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
];

const round = (value: number, digits: number) => {
  const factor = 10 ** digits;
  return (Math.sign(value) * Math.round(Math.abs(value) * factor)) / factor;
};

const plain = (value: number, digits: number) =>
  value.toLocaleString("en-GB", { maximumFractionDigits: digits });

/**
 * A compact figure such as "2.4M". The suffixes are fixed rather than taken from
 * `notation: "compact"`, whose output follows the runtime's locale data and changed
 * between ICU releases (en-GB went from "2.4M" to "2.4m").
 */
export function compactNumber(value: number, maximumFractionDigits = 1): string {
  const abs = Math.abs(value);
  for (let i = 0; i < UNITS.length; i++) {
    const [size, suffix] = UNITS[i]!;
    if (abs < size) continue;
    const scaled = round(value / size, maximumFractionDigits);
    const larger = UNITS[i - 1];
    if (larger && Math.abs(scaled) >= 1000)
      return `${plain(round(value / larger[0], maximumFractionDigits), maximumFractionDigits)}${larger[1]}`;
    return `${plain(scaled, maximumFractionDigits)}${suffix}`;
  }
  return plain(value, maximumFractionDigits);
}
