
import { test } from "node:test";
import assert from "node:assert/strict";

import { parseCode } from "../src/services/codeParser.js";

test("extracts JavaScript functions, classes, and imports", () => {
  const source = `
    import express from "express";

    function greet(name) {
      return name;
    }

    class UserService {}
  `;

  const result = parseCode(source, ".js");

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "greet" && symbol.kind === "function"
    )
  );

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "UserService" && symbol.kind === "class"
    )
  );

  assert.ok(
    result.imports.some((item) => item.source === "express")
  );
});

test("extracts TypeScript interfaces and type aliases", () => {
  const source = `
    interface User {
      id: number;
    }

    type UserName = string;
  `;

  const result = parseCode(source, ".ts");

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "User" && symbol.kind === "interface"
    )
  );

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "UserName" && symbol.kind === "type"
    )
  );
});

test("extracts imports and symbols from TSX", () => {
  const source = `
    import React from "react";

    const App = () => <div>Hello</div>;
  `;

  const result = parseCode(source, ".tsx");

  assert.ok(
    result.imports.some((item) => item.source === "react")
  );

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "App" && symbol.kind === "function"
    )
  );
});


test("excludes local variables and recognizes top-level arrow functions", () => {
  const source = `
    const greet = (name: string) => name;

    function run() {
      const internalValue = 42;
      return internalValue;
    }
  `;

  const result = parseCode(source, ".ts");

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "greet" && symbol.kind === "function"
    )
  );

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "run" && symbol.kind === "function"
    )
  );

  assert.ok(
    !result.symbols.some(
      (symbol) => symbol.name === "internalValue"
    )
  );
});

test("extracts names from destructured top-level declarations", () => {
  const source = `
    const [health, setHealth] = useState(null);
    const { name, age: userAge } = user;
  `;

  const result = parseCode(source, ".ts");

  const names = result.symbols.map((symbol) => symbol.name);

  assert.ok(names.includes("health"));
  assert.ok(names.includes("setHealth"));
  assert.ok(names.includes("name"));
  assert.ok(names.includes("userAge"));
  assert.ok(!names.includes("age"));
});

test("extracts export default function, export default class, and class methods", () => {
  const source = `
    export default function handleRequest() {
      return true;
    }

    export class UserService {
      getUser(id: string) {
        return id;
      }
      saveUser() {}
    }
  `;

  const result = parseCode(source, ".ts");
  const names = result.symbols.map((s) => `${s.kind}:${s.name}`);

  assert.ok(names.includes("function:handleRequest"));
  assert.ok(names.includes("class:UserService"));
  assert.ok(names.includes("function:UserService.getUser"));
  assert.ok(names.includes("function:UserService.saveUser"));

  const anonDefault = parseCode(`export default class { run() {} }`, ".ts");
  assert.ok(anonDefault.symbols.some((s) => s.kind === "class" && s.name === "default"));
  assert.ok(anonDefault.symbols.some((s) => s.kind === "function" && s.name === "default.run"));
});

test("tags import type and export type statements with isTypeOnly", () => {
  const source = `
    import type { User } from "./user";
    import { createUser } from "./user";
    export type { UserDTO } from "./dto";
  `;

  const result = parseCode(source, ".ts");
  assert.equal(result.imports.length, 3);
  assert.equal(result.imports[0]?.isTypeOnly, true);
  assert.equal(result.imports[1]?.isTypeOnly, undefined);
  assert.equal(result.imports[2]?.isTypeOnly, true);
  assert.equal(result.imports[2]?.isReExport, true);
});

test("reports parseError on syntax errors while returning partial symbols and imports", () => {
  const source = `
    import { ok } from "./ok";
    export function validFn() { return 1; }
    export function brokenFn( {
  `;

  const result = parseCode(source, ".ts");
  assert.ok(typeof result.parseError === "string" && result.parseError.length > 0);
  assert.ok(result.imports.some((i) => i.source === "./ok"));
  assert.ok(result.symbols.some((s) => s.name === "validFn"));
});
