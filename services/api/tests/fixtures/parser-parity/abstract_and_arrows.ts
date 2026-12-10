abstract class BaseProcessor {
  abstract process(item: string): string;

  public execute(item: string): string {
    return this.process(item);
  }
}

export class ConcreteProcessor extends BaseProcessor {
  process(item: string): string {
    return normalizeItem(item);
  }
}

export const normalizeItem = (value: string): string => {
  return innerTransform(value);
};

const innerTransform = (value: string): string => value.toUpperCase();
