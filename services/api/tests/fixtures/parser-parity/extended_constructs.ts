export declare function ambientFn(x: string): void;

export interface ServiceContract {
  execute(id: number): Promise<string>;
  readonly status: string;
}

export abstract class ExportedAbstractBase implements ServiceContract {
  readonly status = "ready";
  abstract execute(id: number): Promise<string>;

  static createDefault(): string {
    return "default";
  }

  private internalHelper(): number {
    return 1;
  }

  public usePrivate(): number {
    return this.internalHelper();
  }
}

export class AccessorAndCtorClass {
  private _val = 0;

  constructor(v: number);
  constructor(v: string);
  constructor(v: number | string) {
    this._val = typeof v === "number" ? v : v.length;
  }

  get value(): number {
    return this._val;
  }

  set value(next: number) {
    this._val = next;
  }
}

function CtorParamDeco(_target: unknown, _key: string | symbol | undefined, _idx: number) {}

export class ParamPropCtorClass {
  constructor(
    private x: number,
    @CtorParamDeco public label: string
  ) {
    this.init();
  }

  private init(): void {
    void this.x;
  }
}

export default function defaultOverload(a: string): string;
export default function defaultOverload(a: number): number;
export default function defaultOverload(a: string | number): string | number {
  return a;
}
