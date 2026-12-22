import type { AstNode } from './astUtils';
import {
  asNode,
  getIdentifierName,
  getLiteralString,
  getMemberName,
  getProgramBody,
  getPropertyKey,
  nodeList,
  unwrapTypeExpression,
  walkAst
} from './astUtils';
import { getLinkedModule } from './moduleLinks';

/** An expression with the file and call arguments needed to read its identifiers. */
interface Value {
  node: AstNode;
  scope: StaticScope;
}

export interface StaticScope {
  ast: AstNode;
  /** Arguments of the local function being read. */
  parameters?: ReadonlyMap<string, Value>;
}

type Binding = { expression: AstNode; path: string[] } | { source: string; path: string[] };

const MAX_DEPTH = 40;
const bindingIndexes = new WeakMap<AstNode, Map<string, Binding>>();

/**
 * Reads an expression as an object literal, following variables, spreads, local functions, and local imports
 * without executing code. Values that cannot be read keep their original node.
 */
export function resolveStaticObject(
  expression: unknown,
  ast: AstNode,
  scope: StaticScope = { ast }
): { object: AstNode; /** File that contains the object. */ filePath?: string } | undefined {
  const node = asNode(expression);
  const value = node && resolveObject({ node, scope }, 0);
  if (!value) return undefined;
  return { object: inline(value, 0), filePath: getLinkedModule(value.scope.ast)?.filePath };
}

/** Copies an expression with every readable value written in place. */
export function readStaticValue(expression: AstNode, scope: StaticScope): AstNode {
  return inline({ node: expression, scope }, 0);
}

/** Finds the local function that a call runs, with its arguments available by parameter name. */
export function resolveCalledFunction(
  call: AstNode,
  scope: StaticScope
): { body: AstNode; scope: StaticScope } | undefined {
  return calledFunction(call, scope, 0);
}

/** Reads what a file exports by default, through `export default` or `module.exports`. */
export function resolveDefaultExport(ast: AstNode): ReturnType<typeof resolveStaticObject> {
  const exported = getExport(ast, 'default');
  const value = exported && resolveObject(exported, 0);
  return value && { object: inline(value, 0), filePath: getLinkedModule(value.scope.ast)?.filePath };
}

function resolveObject(value: Value, depth: number): Value | undefined {
  const resolved = resolve(value, depth);
  if (!resolved) return undefined;
  const { node, scope } = resolved;
  if (node.type === 'ObjectExpression') return resolved;
  const branches =
    node.type === 'ConditionalExpression'
      ? [node.consequent, node.alternate]
      : node.type === 'LogicalExpression'
        ? [node.right, node.left]
        : [];
  for (const branch of nodeList(branches)) {
    const object = resolveObject({ node: branch, scope }, depth + 1);
    if (object) return object;
  }
  return undefined;
}

/** Follows references until it reaches an expression that is not a reference. */
function resolve(value: Value, depth: number): Value | undefined {
  if (depth > MAX_DEPTH) return undefined;
  const { scope } = value;
  const node = unwrapTypeExpression(value.node);
  if (!node) return undefined;

  const identifier = getIdentifierName(node);
  if (identifier) {
    const argument = scope.parameters?.get(identifier);
    if (argument) return resolve(argument, depth + 1);
    const binding = getBindings(scope.ast).get(identifier);
    if (!binding) return undefined;
    if ('expression' in binding) return resolvePath({ node: binding.expression, scope }, binding.path, depth + 1);
    return resolveImport(scope.ast, binding.source, binding.path, depth + 1);
  }
  if (node.type === 'MemberExpression') {
    const key = node.computed ? literalText(node.property, scope, depth + 1) : getMemberName(node);
    const target = asNode(node.object);
    return key !== undefined && target ? resolvePath({ node: target, scope }, [key], depth + 1) : undefined;
  }
  if (node.type === 'CallExpression') return resolveCall(node, scope, depth);
  return { node, scope };
}

function resolvePath(value: Value, keys: readonly string[], depth: number): Value | undefined {
  const [key, ...rest] = keys;
  if (key === undefined) return resolve(value, depth);
  const source = requiredModule(value.node);
  if (source) return resolveImport(value.scope.ast, source, keys, depth + 1);
  const identifier = getIdentifierName(value.node);
  const binding =
    identifier && !value.scope.parameters?.has(identifier) ? getBindings(value.scope.ast).get(identifier) : undefined;
  if (binding && 'source' in binding) {
    return resolveImport(value.scope.ast, binding.source, [...binding.path, ...keys], depth + 1);
  }
  const object = resolve(value, depth);
  const property = object?.node.type === 'ObjectExpression' ? findValue(object, key, depth + 1) : undefined;
  return property && resolvePath(property, rest, depth + 1);
}

function resolveCall(node: AstNode, scope: StaticScope, depth: number): Value | undefined {
  const source = requiredModule(node);
  if (source) return resolveImport(scope.ast, source, [], depth + 1);
  const callee = asNode(node.callee);
  const args = nodeList(node.arguments);
  const called = calledFunction(node, scope, depth);
  if (called) {
    const { body } = called;
    const result =
      body.type === 'BlockStatement'
        ? asNode(nodeList(body.body).find(statement => statement.type === 'ReturnStatement')?.argument)
        : body;
    return result && resolve({ node: result, scope: called.scope }, depth + 1);
  }
  if (getMemberName(callee) === 'assign' && getIdentifierName(callee?.object) === 'Object') {
    // `Object.assign({}, a, b)` reads like `{ ...a, ...b }`.
    return {
      node: { type: 'ObjectExpression', properties: args.map(argument => ({ type: 'SpreadElement', argument })) },
      scope
    };
  }
  // Typed identity helpers, such as `defineConfig({ ... })`, return their argument.
  const name = getIdentifierName(callee);
  return name && /^(define\w*Config|createModuleFederationConfig)$/.test(name) && args[0]
    ? resolve({ node: args[0], scope }, depth + 1)
    : undefined;
}

function calledFunction(
  node: AstNode,
  scope: StaticScope,
  depth: number
): { body: AstNode; scope: StaticScope } | undefined {
  const callee = asNode(node.callee);
  const target = callee && resolve({ node: callee, scope }, depth + 1);
  const body = target && isFunction(target.node) ? asNode(target.node.body) : undefined;
  if (!target || !body) return undefined;
  const args = nodeList(node.arguments);
  const parameters = new Map<string, Value>();
  nodeList(target.node.params).forEach((parameter, index) => {
    const name = getIdentifierName(parameter);
    if (name && args[index]) parameters.set(name, { node: args[index], scope });
    if (parameter.type !== 'ObjectPattern' || !args[index]) return;
    for (const item of nodeList(parameter.properties)) {
      const key = getPropertyKey(item);
      const local = getIdentifierName(item.value);
      if (!key || !local) continue;
      const member = { type: 'MemberExpression', object: args[index], property: { type: 'Identifier', name: key } };
      parameters.set(local, { node: member, scope });
    }
  });
  return { body, scope: { ast: target.scope.ast, parameters } };
}

function resolveImport(ast: AstNode, source: string, keys: readonly string[], depth: number): Value | undefined {
  const imported = getLinkedModule(ast)?.imports.get(source);
  if (!imported || depth > MAX_DEPTH) return undefined;
  const [name, ...rest] = keys;
  const named = name === undefined ? undefined : getExport(imported, name);
  if (named) return resolvePath(named, rest, depth + 1);
  // CommonJS exports one object; its properties act as named exports, and it is also the default import.
  const exported = getExport(imported, 'default');
  return exported && resolvePath(exported, name === 'default' ? rest : keys, depth + 1);
}

function getExport(ast: AstNode, name: string): Value | undefined {
  const scope = { ast };
  for (const statement of getProgramBody(ast)) {
    if (statement.type === 'ExportDefaultDeclaration' && name === 'default') {
      const node = asNode(statement.declaration);
      return node && { node, scope };
    }
    if (statement.type === 'ExportNamedDeclaration') {
      for (const declaration of nodeList(asNode(statement.declaration)?.declarations)) {
        const node = asNode(declaration.init);
        if (node && getIdentifierName(declaration.id) === name) return { node, scope };
      }
      const declared = asNode(statement.declaration);
      if (declared && isFunction(declared) && getIdentifierName(declared.id) === name) return { node: declared, scope };
      for (const specifier of nodeList(statement.specifiers)) {
        const local = asNode(specifier.local);
        if (local && getIdentifierName(specifier.exported) === name && !statement.source) return { node: local, scope };
      }
    }
    const assignment = asNode(statement.expression);
    const target = asNode(assignment?.left);
    const node = asNode(assignment?.right);
    if (assignment?.type !== 'AssignmentExpression' || !target || !node) continue;
    const owner = asNode(target.object);
    const member = getMemberName(target);
    if (name === 'default' && getIdentifierName(owner) === 'module' && member === 'exports') return { node, scope };
    const isExports =
      getIdentifierName(owner) === 'exports' ||
      (getIdentifierName(owner?.object) === 'module' && getMemberName(owner) === 'exports');
    if (isExports && member === name) return { node, scope };
  }
  return undefined;
}

/** Finds a property as JavaScript would: the last definition wins, including those from spreads. */
function findValue(object: Value, key: string, depth: number): Value | undefined {
  for (const property of nodeList(object.node.properties).reverse()) {
    if (property.type === 'SpreadElement') {
      const node = asNode(property.argument);
      const spread = node && resolveObject({ node, scope: object.scope }, depth + 1);
      const value = spread && findValue(spread, key, depth + 1);
      if (value) return value;
    } else if (propertyKey(property, object.scope, depth) === key) {
      const node = asNode(property.value);
      return node && { node, scope: object.scope };
    }
  }
  return undefined;
}

function propertyKey(property: AstNode, scope: StaticScope, depth: number): string | undefined {
  return property.computed ? literalText(property.key, scope, depth + 1) : getPropertyKey(property);
}

/** Copies an expression with every readable value written in place. */
function inline(value: Value, depth: number): AstNode {
  const text = literalText(value.node, value.scope, depth);
  if (text !== undefined) return { type: 'Literal', value: text };
  const resolved = resolve(value, depth);
  if (!resolved || depth > MAX_DEPTH) return value.node;
  const { node, scope } = resolved;

  if (node.type === 'ObjectExpression') {
    const properties = new Map<string | AstNode, AstNode>();
    for (const property of nodeList(node.properties)) {
      const argument = asNode(property.argument);
      const spread =
        property.type === 'SpreadElement' && argument ? resolveObject({ node: argument, scope }, depth + 1) : undefined;
      const entries = spread ? nodeList(inline(spread, depth + 1).properties) : [property];
      for (const entry of entries) {
        const entryValue = asNode(entry.value);
        const key = spread ? getPropertyKey(entry) : propertyKey(entry, scope, depth);
        const copy =
          spread || key === undefined || !entryValue
            ? entry
            : {
                type: 'Property',
                key: { type: 'Literal', value: key },
                value: inline({ node: entryValue, scope }, depth + 1)
              };
        properties.set(key ?? entry, copy);
      }
    }
    return { type: 'ObjectExpression', properties: [...properties.values()] };
  }
  if (node.type === 'ArrayExpression') {
    const elements = nodeList(node.elements).flatMap(element => {
      const argument = element.type === 'SpreadElement' ? asNode(element.argument) : undefined;
      const item = inline({ node: argument ?? element, scope }, depth + 1);
      return argument && item.type === 'ArrayExpression' ? nodeList(item.elements) : [argument ? element : item];
    });
    return { type: 'ArrayExpression', elements };
  }
  if (node.type === 'ConditionalExpression' || node.type === 'LogicalExpression') {
    const object = resolveObject(resolved, depth + 1);
    if (object) return inline(object, depth + 1);
  }
  return node.type === 'Literal' ? node : value.node;
}

function literalText(expression: unknown, scope: StaticScope, depth: number): string | undefined {
  const node = asNode(expression);
  const resolved = node && resolve({ node, scope }, depth);
  if (!resolved) return undefined;
  const literal = getLiteralString(resolved.node);
  if (literal !== undefined) return literal;
  if (resolved.node.type === 'TemplateLiteral') {
    const texts = nodeList(resolved.node.quasis).map(item => (item.value as { cooked?: unknown }).cooked);
    const values = nodeList(resolved.node.expressions).map(item => partText(item, resolved.scope, depth + 1));
    if (values.includes(undefined)) return undefined;
    return texts.map((text, index) => `${String(text)}${values[index] ?? ''}`).join('');
  }
  if (resolved.node.type === 'BinaryExpression' && resolved.node.operator === '+') {
    const left = literalText(resolved.node.left, resolved.scope, depth + 1);
    const right = left === undefined ? undefined : partText(resolved.node.right, resolved.scope, depth + 1);
    return right === undefined ? undefined : `${left}${right}`;
  }
  return undefined;
}

/** Text of a value joined to a string, where numbers such as ports are also valid. */
function partText(expression: unknown, scope: StaticScope, depth: number): string | undefined {
  const node = asNode(expression);
  const resolved = node && resolve({ node, scope }, depth);
  return typeof resolved?.node.value === 'number' ? String(resolved.node.value) : literalText(node, scope, depth);
}

function requiredModule(node: AstNode): string | undefined {
  return node.type === 'CallExpression' && getIdentifierName(node.callee) === 'require'
    ? getLiteralString(nodeList(node.arguments)[0])
    : undefined;
}

function isFunction(node: AstNode): boolean {
  return ['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(node.type);
}

/** Indexes names with one known value. Reassigned, repeated, and parameter names are ambiguous, so they are left out. */
function getBindings(ast: AstNode): Map<string, Binding> {
  const cached = bindingIndexes.get(ast);
  if (cached) return cached;
  const bindings = new Map<string, Binding>();
  const ambiguous = new Set<string>();
  const add = (name: string | undefined, binding: Binding): void => {
    if (!name) return;
    if (bindings.has(name)) ambiguous.add(name);
    bindings.set(name, binding);
  };
  const addPattern = (pattern: AstNode | undefined, expression: AstNode, keys: string[]): void => {
    if (pattern?.type !== 'ObjectPattern') return add(getIdentifierName(pattern), { expression, path: keys });
    for (const property of nodeList(pattern.properties)) {
      const key = getPropertyKey(property);
      if (key && !property.computed) addPattern(asNode(property.value), expression, [...keys, key]);
    }
  };

  walkAst(ast, node => {
    if (node.type === 'VariableDeclarator') {
      const expression = asNode(node.init);
      if (expression) addPattern(asNode(node.id), expression, []);
    } else if (node.type === 'ImportDeclaration') {
      const source = getLiteralString(node.source) ?? '';
      for (const specifier of nodeList(node.specifiers)) {
        const imported =
          specifier.type === 'ImportDefaultSpecifier'
            ? 'default'
            : (getIdentifierName(specifier.imported) ?? getLiteralString(specifier.imported));
        add(getIdentifierName(specifier.local), { source, path: imported ? [imported] : [] });
      }
    } else if (node.type === 'AssignmentExpression' || node.type === 'UpdateExpression') {
      const name = getIdentifierName(node.left ?? node.argument);
      if (name) ambiguous.add(name);
    }
    if (isFunction(node)) {
      if (node.type === 'FunctionDeclaration') add(getIdentifierName(node.id), { expression: node, path: [] });
      for (const parameter of nodeList(node.params)) {
        walkAst(parameter, item => {
          const name = getIdentifierName(item);
          if (name) ambiguous.add(name);
        });
      }
    }
  });
  for (const name of ambiguous) bindings.delete(name);
  bindingIndexes.set(ast, bindings);
  return bindings;
}
