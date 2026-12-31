// Run on Windows with JAVA_HOME set. Optional argument: a JSON array of catalog notes.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { groupSubjects } from "../js/modules/subjects.js";

const cases = [
  ["Computer network", ...Array(7).fill("Computer Networks"), "Computer Networks Lab"],
  ["E commerce", "E-commerce", "eCommerce", "Programming  Languages", "programing language"],
  ["Computer Graphics", "Computer Grafics", "Data Structures & Algorithms", "Data Structure and Algorithm"],
  ["", "  ", "Physics I", "Physics II", "C", "C#", "C++", "CS101", "CS102", "CS101 Lab"],
  ["  Computer   network ", "Computer Networks", "Computer Networks", "Computer network"],
];
if (process.argv[2]) {
  const notes = JSON.parse(readFileSync(process.argv[2], "utf8").replace(/^\uFEFF/, ""));
  for (const semester of new Set(notes.map(n => n.semester))) {
    const rows = notes.filter(n => n.semester === semester);
    cases.push(rows.map(n => n.subject));
    for (const branch of new Set(rows.flatMap(n => n.branches ?? [])))
      cases.push(rows.filter(n => n.branches.includes(branch)).map(n => n.subject));
  }
}

// Generate assertions from the website, never duplicate its normalization rules here.
function checks(java) {
  const code = [];
  const method = name => java ? name : name[0].toUpperCase() + name.slice(1);
  const quote = JSON.stringify;
  for (const labels of cases) {
    const notes = labels.map(subject => ({subject}));
    const {groups, byNote} = groupSubjects(notes);
    code.push("{ SubjectGroups g = new SubjectGroups();");
    for (const label of labels) code.push("g."+method("add")+"("+quote(label)+");");
    const size = "g."+method("choices")+"()."+(java ? "size()" : "Length");
    code.push("if ("+size+" != "+(groups.size+1)+') throw new Exception("choice count");');
    for (const note of notes) {
      const name = quote(byNote.get(note).name);
      const arg = quote(note.subject);
      const actual = "g."+method("name")+"("+arg+")";
      const test = java ? name+".equals("+actual+")" : name+" == "+actual;
      code.push("if (!("+test+')) throw new Exception("label");');
      const term = note.subject.trim().replace(/\s+/g," ").toLowerCase();
      if (term) code.push("if (!g."+method("matching")+"("+quote(term)+")."+method("contains")+"("+name+')) throw new Exception("search");');
    }
    code.push("}");
  }
  return code.join("\n");
}
const dir = mkdtempSync(join(tmpdir(), "notepilot-subjects-"));
const src = file => fileURLToPath(new URL(file, import.meta.url));
const run = (exe, ...args) => execFileSync(exe, args, {cwd:dir, stdio:"inherit"});
try {
  const pkg = "io.github.hannsraaz.notepilot";
  writeFileSync(join(dir,"Check.java"),"package "+pkg+"; class Check { public static void main(String[] args) throws Exception {\n"+checks(true)+"}}");
  const bin = join(process.env.JAVA_HOME, "bin");
  run(join(bin,"javac.exe"),"-encoding","UTF-8","-d",dir,src("android/SubjectGroups.java"),"Check.java");
  run(join(bin,"java.exe"),"-cp",dir,pkg+".Check");
  writeFileSync(join(dir,"Check.cs"),"using System; class Check { static void Main() {\n"+checks(false)+"}}");
  run(join(process.env.WINDIR,"Microsoft.NET/Framework64/v4.0.30319/csc.exe"),"/nologo","/codepage:65001",src("windows/SubjectGroups.cs"),"Check.cs");
  run(join(dir,"Check.exe"));
  console.log("Android and Windows match website for",cases.length,"subject sets");
} finally {
  rmSync(dir,{recursive:true,force:true});
}
