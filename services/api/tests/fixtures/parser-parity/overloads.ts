export function parseValue(input: string): string;
export function parseValue(input: number): number;
export function parseValue(input: string | number): string | number {
  return formatValue(input);
}

function formatValue(v: string | number): string | number {
  return v;
}

export class Converter {
  convert(v: string): number;
  convert(v: number): string;
  convert(v: string | number): string | number {
    return formatValue(v);
  }
}
