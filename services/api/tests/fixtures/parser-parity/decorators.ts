function ClassDeco(_target: unknown) {}
function MethodDeco(_target: unknown, _key: string, _desc: PropertyDescriptor) {}
function PropDeco(_target: unknown, _key: string) {}
function ParamDeco(_target: unknown, _key: string | symbol | undefined, _idx: number) {}

@ClassDeco
export class DecoratedService {
  @PropDeco
  public label = "svc";

  @MethodDeco
  public run(@ParamDeco input: string): string {
    return helperFn(input);
  }
}

export @ClassDeco class ExportBeforeDecoService {
  @MethodDeco
  public ping(): string {
    return helperFn("ok");
  }
}

function helperFn(s: string): string {
  return s.trim();
}
