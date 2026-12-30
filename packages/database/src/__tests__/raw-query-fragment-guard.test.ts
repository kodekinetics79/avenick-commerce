import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * No `Prisma.sql` / `Prisma.join` fragment inside a tagged raw query.
 *
 * In a built app the client and the service code can hold different copies of
 * Prisma, and `db.$queryRaw`...`` binds a foreign fragment as a jsonb
 * parameter (see raw-query-two-prisma-copies). `db.$queryRaw(Prisma.sql`...`)`
 * flattens the fragment with the copy that built it.
 *
 * This asks the type checker, so it also catches fragments held in constants,
 * returned by helpers or chosen by a condition. A value it cannot type (`any`)
 * is refused too.
 */
const root = path.resolve(__dirname, "../../../..");
const TAGGED_RAW = /\$(queryRaw|executeRaw)\b/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["node_modules", ".next", "dist", "coverage", "__tests__"].includes(entry.name) ? [] : sources(full);
    }
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec|d)\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

function fragmentsInTaggedRawQueries(files: string[], virtual: Record<string, string> = {}): string[] {
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile } = host;
  host.fileExists = (file) => file in virtual || fileExists(file);
  host.readFile = (file) => virtual[file] ?? readFile(file);
  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();

  const unsafe = (type: ts.Type): boolean =>
    Boolean(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) ||
    (type.isUnion() ? type.types.some(unsafe) : type.getSymbol()?.getName() === "Sql");

  return files.flatMap((file) => {
    const source = program.getSourceFile(file)!;
    const found: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isTaggedTemplateExpression(node) && TAGGED_RAW.test(node.tag.getText(source)) && ts.isTemplateExpression(node.template)) {
        for (const { expression } of node.template.templateSpans) {
          if (!unsafe(checker.getTypeAtLocation(expression))) continue;
          const line = source.getLineAndCharacterOfPosition(expression.getStart(source)).line + 1;
          found.push(`${path.relative(root, file)}:${line} \${${expression.getText(source)}}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
  });
}

describe("tagged raw queries", () => {
  it("catches a fragment, however it reaches the template", () => {
    const file = path.join(__dirname, "guard-fixture.virtual.ts");
    const found = fragmentsInTaggedRawQueries([file], {
      [file]: `
        import { Prisma, type PrismaClient } from "@prisma/client";
        import { SOLD_ORDER_SQL } from "../services/order-sales";
        declare const db: PrismaClient;
        declare const flag: boolean;
        declare const loose: any;
        const helper = () => Prisma.sql\`TRUE\`;
        db.$queryRaw\`SELECT 1 WHERE \${SOLD_ORDER_SQL}\`;
        db.$queryRaw<unknown[]>\`SELECT 1 WHERE 1 IN (\${Prisma.join([1])})\`;
        db.$executeRaw\`SELECT \${helper()}, \${flag ? Prisma.empty : "x"}, \${loose}\`;
        db.$queryRaw\`SELECT \${1}, \${"text"}, \${new Date()}, \${flag}\`;
        db.$queryRaw(Prisma.sql\`SELECT 1 WHERE \${SOLD_ORDER_SQL}\`);
      `,
    });
    expect(found.map((entry) => entry.slice(entry.indexOf(" ") + 1))).toEqual([
      "${SOLD_ORDER_SQL}",
      "${Prisma.join([1])}",
      "${helper()}",
      '${flag ? Prisma.empty : "x"}',
      "${loose}",
    ]);
  });

  it("are not given fragments anywhere in apps or packages", () => {
    const files = ["apps", "packages"]
      .flatMap((dir) => sources(path.join(root, dir)))
      .filter((file) => TAGGED_RAW.test(readFileSync(file, "utf8")));
    expect(files.length).toBeGreaterThan(10);
    expect(fragmentsInTaggedRawQueries(files), "Use the object form: db.$queryRaw(Prisma.sql`...`)").toEqual([]);
  });
});
