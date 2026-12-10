import * as ns from "./ns";
import defVal, { namedA, namedB as aliasedB } from "./mod";
import type { MyType } from "./types";

export { foo, bar as baz } from "./reexport-source";
export * from "./wildcard-source";
export type { ReexportedType } from "./types";

export const exportedConst = 1;
const deferred = 2;
export { deferred };

export default function defaultAction(x: MyType): number {
  ns.ping();
  return defVal(namedA(), aliasedB(x));
}
