// The public types of every package entry as text, for test/public-types-snapshot.test.ts. A named type that a public
// signature reaches but no entry exports is listed apart, so a leaked internal type shows up in review.
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const root = join(import.meta.dirname, '..')
const FLAGS = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseFullyQualifiedType |
  ts.TypeFormatFlags.WriteArrayAsGenericType | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope
const UNFOLDING = ts.ObjectFlags.Mapped | ts.ObjectFlags.Instantiated
const NAMED = ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Class | ts.SymbolFlags.Enum

/** The source file of each package entry, from the `types` paths of the `exports` map. */
export function publicEntries(): { subpath: string, file: string }[] {
  const exports = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    exports: Record<string, string | { import: { types?: string } }>
  }).exports
  return Object.entries(exports).flatMap(([subpath, entry]) => {
    if (typeof entry === 'string') return []
    const match = /^\.\/dist\/types\/(.+)\.d\.ts$/u.exec(entry.import.types ?? '')
    if (match === null) throw new Error(`unmapped public declaration: ${subpath}`)
    return [{ subpath, file: join(root, `${match[1]}.ts`) }]
  })
}

class ApiPrinter {
  private readonly checker: ts.TypeChecker
  private readonly exported = new Set<ts.Symbol>()
  private readonly reached = new Map<ts.Symbol, string>()
  private readonly walked = new Set<ts.Type>()
  private readonly program: ts.Program

  constructor(program: ts.Program) {
    this.program = program
    this.checker = program.getTypeChecker()
  }

  report(entries: readonly { subpath: string, file: string }[]): string {
    const sections = entries.map((entry) => ({ subpath: entry.subpath, symbols: this.exportsOf(entry.file) }))
    for (const section of sections) for (const symbol of section.symbols) this.exported.add(this.target(symbol))
    const out: string[] = []
    for (const section of sections) {
      out.push(`== ${section.subpath}`, '')
      for (const symbol of section.symbols) out.push(...this.declaration(symbol.getName(), this.target(symbol)), '')
    }
    out.push(...this.unexported())
    return `${out.join('\n').trimEnd()}\n`
  }

  private exportsOf(file: string): ts.Symbol[] {
    const source = this.program.getSourceFile(file)
    const module = source === undefined ? undefined : this.checker.getSymbolAtLocation(source)
    if (module === undefined) throw new Error(`no module symbol for ${relative(root, file)}`)
    return this.checker.getExportsOfModule(module).sort((a, b) => a.getName().localeCompare(b.getName()))
  }

  private target(symbol: ts.Symbol): ts.Symbol {
    return (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : this.checker.getAliasedSymbol(symbol)
  }

  /** Named types reached from the public ones that no entry exports, walked until no new one turns up. */
  private unexported(): string[] {
    const out: string[] = []
    const printed = new Set<ts.Symbol>()
    for (let pending = this.pending(printed); pending.length > 0; pending = this.pending(printed)) {
      for (const symbol of pending) {
        printed.add(symbol)
        out.push(...this.declaration(this.reached.get(symbol) ?? symbol.getName(), symbol), '')
      }
    }
    if (out.length === 0) return []
    return ['== reachable from a public signature, not exported', '', ...out]
  }

  private pending(printed: ReadonlySet<ts.Symbol>): ts.Symbol[] {
    return [...this.reached.keys()].filter((symbol) => !this.exported.has(symbol) && !printed.has(symbol))
      .sort((a, b) => (this.reached.get(a) ?? '').localeCompare(this.reached.get(b) ?? ''))
  }

  private declaration(name: string, symbol: ts.Symbol): string[] {
    for (const node of symbol.declarations ?? []) this.visit(node)
    if ((symbol.flags & ts.SymbolFlags.Class) !== 0) return this.classLines(name, symbol)
    if ((symbol.flags & ts.SymbolFlags.Interface) !== 0) return this.interfaceLines(name, symbol)
    if ((symbol.flags & ts.SymbolFlags.TypeAlias) !== 0) {
      const type = this.checker.getDeclaredTypeOfSymbol(symbol)
      this.walk(type, true)
      const declaration = symbol.declarations?.find(ts.isTypeAliasDeclaration)
      const text = declaration === undefined ? this.checker.typeToString(type, undefined, FLAGS | ts.TypeFormatFlags.InTypeAlias)
        : declaration.type.getText().replace(/\s+/gu, ' ')
      return [`type ${name}${this.typeParameters(symbol)} = ${text}`, ...this.docTags(symbol)]
    }
    if ((symbol.flags & ts.SymbolFlags.Function) !== 0) return this.functionLines(name, symbol)
    return [`const ${name}: ${this.declaredText(symbol.valueDeclaration, this.typeOf(symbol))}`, ...this.docTags(symbol)]
  }

  private functionLines(name: string, symbol: ts.Symbol): string[] {
    const signatures = this.typeOf(symbol).getCallSignatures()
    return [...signatures.map((signature) => `function ${name}${this.signatureText(signature)}`), ...this.docTags(symbol)]
  }

  private interfaceLines(name: string, symbol: ts.Symbol): string[] {
    const type = this.checker.getDeclaredTypeOfSymbol(symbol)
    const bases = this.checker.getBaseTypes(type as ts.InterfaceType).map((base) => this.typeText(base))
    const head = `interface ${name}${this.typeParameters(symbol)}${bases.length > 0 ? ` extends ${bases.join(', ')}` : ''} {`
    return [head, ...this.memberLines(type), '}', ...this.docTags(symbol)]
  }

  private classLines(name: string, symbol: ts.Symbol): string[] {
    const instance = this.checker.getDeclaredTypeOfSymbol(symbol)
    const bases = this.checker.getBaseTypes(instance as ts.InterfaceType).map((base) => this.typeText(base))
    const statics = this.typeOf(symbol)
    const constructors = statics.getConstructSignatures().map((signature) => `  constructor${this.signatureText(signature, false)}`)
    const staticMembers = this.checker.getPropertiesOfType(statics).filter((member) => member.getName() !== 'prototype')
      .map((member) => `  static ${this.propertyText(member)}`)
    const head = `class ${name}${this.typeParameters(symbol)}${bases.length > 0 ? ` extends ${bases.join(', ')}` : ''} {`
    return [head, ...constructors, ...staticMembers, ...this.memberLines(instance), '}', ...this.docTags(symbol)]
  }

  private memberLines(type: ts.Type): string[] {
    const lines = this.checker.getPropertiesOfType(type).filter((member) => this.isPublicMember(member))
      .map((member) => `  ${this.propertyText(member)}`)
    for (const signature of type.getCallSignatures()) lines.push(`  ${this.signatureText(signature)}`)
    for (const info of this.checker.getIndexInfosOfType(type)) {
      this.walk(info.type)
      lines.push(`  [key: ${this.typeText(info.keyType)}]: ${this.typeText(info.type)}`)
    }
    return lines
  }

  private isPublicMember(member: ts.Symbol): boolean {
    const modifiers = member.valueDeclaration === undefined ? 0 : ts.getCombinedModifierFlags(member.valueDeclaration)
    return (modifiers & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) === 0 && !member.getName().startsWith('__')
  }

  private propertyText(member: ts.Symbol): string {
    const optional = (member.flags & ts.SymbolFlags.Optional) !== 0 ? '?' : ''
    const declaration = member.valueDeclaration ?? member.declarations?.[0]
    const modifiers = declaration === undefined ? 0 : ts.getCombinedModifierFlags(declaration)
    const readonly = (modifiers & ts.ModifierFlags.Readonly) !== 0 ? 'readonly ' : ''
    const type = this.typeOf(member)
    const tags = this.docTags(member).map((tag) => ` ${tag.trim()}`).join('')
    if ((member.flags & ts.SymbolFlags.Method) !== 0) {
      return type.getCallSignatures().map((signature) => `${member.getName()}${optional}${this.signatureText(signature)}`)
        .join('; ') + tags
    }
    return `${readonly}${member.getName()}${optional}: ${this.declaredText(declaration, type)}${tags}`
  }

  /** The type as the declaration spells it, so a named type stays named; the checker's text where it spells none. */
  private declaredText(declaration: ts.Node | undefined, type: ts.Type): string {
    const node = declaration !== undefined && 'type' in declaration ? declaration.type : undefined
    if (node === undefined || !ts.isTypeNode(node as ts.Node)) return this.typeText(type)
    this.walk(type)
    return (node as ts.TypeNode).getText().replace(/\s+/gu, ' ')
  }

  private signatureText(signature: ts.Signature, withReturn = true): string {
    const declaration = signature.getDeclaration() as ts.SignatureDeclaration | undefined
    const parameters = signature.getParameters().map((parameter) => this.parameterText(parameter))
    const head = declaration?.typeParameters?.map((parameter) => parameter.getText().replace(/\s+/gu, ' ')).join(', ') ??
      signature.getTypeParameters()?.map((parameter) => this.typeText(parameter)).join(', ')
    const text = `${head === undefined ? '' : `<${head}>`}(${parameters.join(', ')})`
    return withReturn ? `${text}: ${this.declaredText(declaration, signature.getReturnType())}` : text
  }

  private parameterText(parameter: ts.Symbol): string {
    const declaration = parameter.valueDeclaration
    if (declaration === undefined || !ts.isParameter(declaration)) return `${parameter.getName()}: ${this.typeText(this.typeOf(parameter))}`
    const rest = declaration.dotDotDotToken === undefined ? '' : '...'
    const optional = declaration.questionToken !== undefined || declaration.initializer !== undefined ? '?' : ''
    return `${rest}${parameter.getName()}${optional}: ${this.declaredText(declaration, this.typeOf(parameter))}`
  }

  private typeParameters(symbol: ts.Symbol): string {
    const declaration = symbol.declarations?.find((node) => ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) ||
      ts.isClassDeclaration(node))
    const parameters = declaration?.typeParameters
    if (parameters === undefined || parameters.length === 0) return ''
    return `<${parameters.map((parameter) => parameter.getText().replace(/\s+/gu, ' ')).join(', ')}>`
  }


  private docTags(symbol: ts.Symbol): string[] {
    return symbol.getJsDocTags(this.checker).filter((tag) => tag.name === 'experimental' || tag.name === 'deprecated')
      .map((tag) => `  @${tag.name}`)
  }

  private typeOf(symbol: ts.Symbol): ts.Type {
    const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0]
    if (declaration === undefined) return this.checker.getDeclaredTypeOfSymbol(symbol)
    return this.checker.getTypeOfSymbolAtLocation(symbol, declaration)
  }

  private typeText(type: ts.Type): string {
    this.walk(type)
    return this.checker.typeToString(type, undefined, FLAGS)
  }

  /** Records the named project types `type` reaches. `self` skips the alias of a type alias being printed. */
  private walk(type: ts.Type, self = false): void {
    if (this.walked.has(type)) return
    this.walked.add(type)
    if (!self) this.note(type.aliasSymbol)
    for (const argument of type.aliasTypeArguments ?? []) this.walk(argument)
    if (type.isUnionOrIntersection()) for (const part of type.types) this.walk(part)
    if ((type.flags & ts.TypeFlags.Object) === 0) return
    const object = type as ts.ObjectType
    if ((object.objectFlags & ts.ObjectFlags.Reference) !== 0) {
      for (const argument of this.checker.getTypeArguments(object as ts.TypeReference)) this.walk(argument)
    }
    if (this.note(type.getSymbol())) return
    // Members of a literal type are walked; those of a mapped or instantiated type can unfold without end.
    if ((object.objectFlags & ts.ObjectFlags.Anonymous) === 0 || (object.objectFlags & UNFOLDING) !== 0) return
    this.walkMembers(type)
  }

  /** Notes every named type a declaration spells, including those inside conditional and mapped types. */
  private visit(node: ts.Node): void {
    if (ts.isBlock(node) || this.isHidden(node)) return
    if (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) {
      if (node.type !== undefined) this.visit(node.type)
      return
    }
    if (ts.isTypeReferenceNode(node)) this.note(this.resolved(node.typeName))
    else if (ts.isExpressionWithTypeArguments(node)) this.note(this.resolved(node.expression))
    ts.forEachChild(node, (child) => this.visit(child))
  }

  private isHidden(node: ts.Node): boolean {
    if (!ts.isClassElement(node)) return false
    return (ts.getCombinedModifierFlags(node) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !== 0
  }

  private resolved(name: ts.Node): ts.Symbol | undefined {
    const symbol = this.checker.getSymbolAtLocation(name)
    return symbol === undefined ? undefined : this.target(symbol)
  }

  private walkMembers(type: ts.Type): void {
    for (const member of this.checker.getPropertiesOfType(type)) this.walk(this.typeOf(member))
    for (const signature of [...type.getCallSignatures(), ...type.getConstructSignatures()]) {
      for (const parameter of signature.getParameters()) this.walk(this.typeOf(parameter))
      this.walk(signature.getReturnType())
    }
    for (const info of this.checker.getIndexInfosOfType(type)) this.walk(info.type)
  }

  /** True for a named type declared in this project, which is printed on its own instead of walked inline. */
  private note(symbol: ts.Symbol | undefined): boolean {
    if (symbol === undefined || (symbol.flags & NAMED) === 0) return false
    const file = symbol.declarations?.[0]?.getSourceFile().fileName
    if (file === undefined || file.includes('/node_modules/') || !file.startsWith(root)) return false
    if (!this.reached.has(symbol)) this.reached.set(symbol, `${symbol.getName()} (${relative(root, file)})`)
    return true
  }
}

export function publicApiReport(): string {
  const config = ts.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.json'), {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw new Error(String(diagnostic.messageText)) },
  })
  if (config === undefined) throw new Error('tsconfig.json did not parse')
  const entries = publicEntries()
  const program = ts.createProgram(entries.map((entry) => entry.file), { ...config.options, noEmit: true })
  return new ApiPrinter(program).report(entries)
}
