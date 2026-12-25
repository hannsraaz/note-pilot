import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { readFileSync } from "node:fs";

const require = createRequire(new URL("../backend/package.json", import.meta.url));
const { parse } = require("acorn");
const { fullAncestor } = require("acorn-walk");
const entity = /\/(users|notes|comments|savedNotes|likedNotes)(?=[/?`])/g;
const route = (method, path) => "api:" + method + " " + path;

// Input is text, never executed. Only emit identifiers, normalized paths and spans.
function scan(file, source) {
  const ast = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true });
  const nodes = [], edges = [], refs = new Map(), owners = new Map();
  const mod = file + "#module";
  const node = (id, kind, name, n) => {
    nodes.push([id, kind, name, n.loc.start.line, n.loc.end.line]);
    owners.set(n, id);
  };
  const edge = (a, k, b, line, inferred = false) => edges.push([a,k,b,line,inferred]);
  node(mod, "module", posix.basename(file), ast);
  const resolve = path => posix.normalize(posix.join(posix.dirname(file),path.split("?")[0]));
  const bindings = new Map();
  for (const decl of ast.body) {
    if (decl.type !== "ImportDeclaration") continue;
    const path = decl.source.value;
    if (!path.startsWith(".")) {
      if (/^(node:)?[\w@./-]+$/.test(path)) edge(mod,"DEPENDS_ON","pkg:"+path,decl.loc.start.line);
      continue;
    }
    const target = resolve(path);
    edge(file,"IMPORTS",target,decl.loc.start.line);
    for (const spec of decl.specifiers) {
      const id = target + "#" + (spec.imported?.name || "default");
      bindings.set(spec.local.name,id);
      edge(mod,"IMPORTS",id,decl.loc.start.line);
    }
  }
  // Keep named re-exports as explicit indirection, owned by the forwarding file.
  for (const decl of ast.body) {
    if (decl.type === "ExportDefaultDeclaration") {
      const id = file+"#default";
      node(id,"symbol","default",decl);
      edge(mod,"EXPORTS",id,decl.loc.start.line);
      if (decl.declaration.name) edge(id,"RELATES_TO",file+"#"+decl.declaration.name,decl.loc.start.line);
    }
    if (decl.type !== "ExportNamedDeclaration") continue;
    for (const spec of decl.specifiers) {
      const local = spec.local.name, name = spec.exported.name, id = file+"#"+name;
      const target = decl.source ? resolve(decl.source.value)+"#"+local :
        bindings.get(local) || file+"#"+local;
      edge(mod,"EXPORTS",id,spec.loc.start.line);
      if (id !== target) {
        node(id,"symbol",name,spec);
        edge(id,"IMPORTS",target,spec.loc.start.line);
      }
    }
  }
  const calls = [];
  fullAncestor(ast, (n, state, stack) => {
    const parent = stack.at(-2), line = n.loc.start.line;
    const top = stack.length <= 3;
    let name, kind;
    if (n.type === "FunctionDeclaration" || n.type === "ClassDeclaration") {
      name = n.id?.name || "default";
      kind = n.type === "ClassDeclaration" ? "class" : "function";
    } else if (n.type === "VariableDeclarator" && stack.length <= 4) {
      name = n.id.name;
      kind = /Function/.test(n.init?.type) ? "function" : "symbol";
    } else if ((n.type === "MethodDefinition" || n.method) && n.key?.name) {
      const cls = stack.find(t => t.type === "ClassDeclaration");
      name = (cls ? cls.id.name+"." : "") + n.key.name;
      kind = "function";
    } else if (n.type === "CallExpression" && n.callee.name === "test") {
      // Test labels may contain fixtures. Fingerprint them instead of storing literals.
      const title = n.arguments[0]?.value;
      name = "test-"+createHash("sha256").update(String(title ?? line)).digest("hex").slice(0,12);
      kind = "test";
    }
    if (name) {
      const id = file+"#"+name;
      node(id,kind,name,n);
      refs.set(name,id);
      if (stack.some(s=>s.type==="ExportNamedDeclaration") && (top || n.type==="VariableDeclarator"))
        edge(mod,"EXPORTS",id,line);
      if (n.superClass?.name) calls.push([id,"EXTENDS",n.superClass.name,line]);
    }
    if (n.type==="MemberExpression" && n.object.type==="MemberExpression" &&
        n.object.object.name==="process" && n.object.property.name==="env" && n.property.name)
      edge(file,"READS","config:"+n.property.name,line);
    if (n.type === "MemberExpression" && n.object.name === "env" && n.property.name)
      edge(file,"READS","config:"+n.property.name,line);
    if (n.type === "ImportExpression" && n.source.value?.startsWith(".")) {
      edge(file,"IMPORTS",resolve(n.source.value),line);
    }
    if (n.type === "CallExpression" || n.type === "NewExpression") {
      calls.push([stack.slice(),"CALLS",n.callee.name,line,n]);
    }
  });

  // Recognize NotePilot's literal guards and named path.match guards.
  if (file === "backend/src/index.js") {
    const patterns = new Map();
    let path, start;
    const lines = source.split("\n");
    lines.forEach((s,i)=>{
      const literal = s.match(/path === "([/\w-]+)"/g);
      const capture = s.match(/const (\w+) = path\.match\(\/\^(.+)\$\/\)/);
      if (capture) {
        path = capture[2].replaceAll("\\/","/").replaceAll("([^/]+)",":id");
        patterns.set(capture[1],path);
      }
      if (literal) path = literal.at(-1).split('"')[1];
      const match = s.match(/if \((\w+Match) /);
      if (match) path = patterns.get(match[1]);
      const verb = s.match(/method === "(GET|PUT|POST|DELETE|PATCH)"/)?.[1];
      if (!path || (!verb && !literal) || !/^\/api\/[\w/:-]+$/.test(path)) return;
      start = i+1;
      const indent = s.search(/\S/);
      let end=i+1;
      while (end<lines.length && !lines[end].startsWith(" ".repeat(indent)+"}")) end++;
      const id=route(verb||"ANY",path);
      nodes.push([id,"api",id.slice(4),start,Math.min(end+1,lines.length)]);
      edge(file+"#fetch","IMPLEMENTS",id,start);
      if (literal?.length>1 && literal[0]==='path === "/"') {
        nodes.push(["api:ANY /","api","ANY /",start,end+1]);
        edge(file+"#fetch","IMPLEMENTS","api:ANY /",start);
      }
    });
  }

  for (const [stack,k,callee,line,n] of calls) {
    if (!n) {
      edge(stack,k,bindings.get(callee)||refs.get(callee)||file+"#"+callee,line,true);
      continue;
    }
    const caller = stack.map(t=>owners.get(t)).filter(Boolean).at(-1) || mod;
    const api = nodes.find(row=>row[1]==="api" && line>=row[3] && line<=row[4]);
    const src = api?.[0] || caller;
    const dest = bindings.get(callee)||refs.get(callee);
    if (dest) edge(src,caller.startsWith(file+"#test-")?"TESTS":k,dest,line,true);
    if (caller.startsWith(file+"#test-") && n.callee.type==="MemberExpression" &&
        n.callee.property.name==="fetch" && bindings.has(n.callee.object.name)) {
      edge(caller,"TESTS",bindings.get(n.callee.object.name).replace(/#default$/,"#fetch"),line,true);
    }
    const arg=n.arguments[0];
    if (callee==="apiRequest" && arg) {
      const path=(arg.quasis?.map(q=>q.value.raw).join(":id") || arg.value || "").toString().split("?")[0];
      const method=n.arguments[1]?.properties?.find(p=>p.key?.name==="method")?.value?.value || "GET";
      if (/^\/api\/[\w/:-]+$/.test(path)) edge(src,"CALLS",route(method,path),line,true);
    }

    if (file==="backend/src/firebase.js" && ["firestoreFetch","fetch"].includes(callee)) {
      const owner=nodes.find(t=>t[0]===caller);
      const body=source.split("\n").slice(owner[3]-1,owner[4]).join("\n");
      for(const m of body.matchAll(entity)) {
        const write=/^#(create|sync|delete|toggle|update|add|increment|record)/.test(caller.slice(file.length));
        edge(caller,write?"WRITES":"READS","db:"+m[1],line,true);
      }
    }
  }
  return {nodes,edges};
}
const result={};
for (const [file,src] of Object.entries(JSON.parse(readFileSync(0,"utf8")))) {
  try { result[file]=scan(file,src); }
  catch (e) { console.error("Cannot parse",file,"at line",e.loc?.line); process.exit(1); }
}
console.log(JSON.stringify(result));
