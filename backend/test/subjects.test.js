import test from "node:test";
import assert from "node:assert/strict";
import { groupSubjects } from "../../js/modules/subjects.js";

test("Semester 6 combines network variants without changing the eight PDFs", () => {
  const notes = ["Computer network", ...Array(7).fill("Computer Networks")]
    .map((subject, id) => Object.freeze({ id, subject }));
  const { groups, byNote } = groupSubjects(notes);
  assert.equal(groups.size, 1);
  const group = byNote.get(notes[0]);
  assert.equal(group.name, "Computer Networks");
  assert.equal(group.count, 8);
  assert.ok(notes.every(note => byNote.get(note) === group));
  assert.equal(groupSubjects([notes[0]]).byNote.get(notes[0]).count, 1);
});

test("common spacing, spelling and sound variants share one filter", () => {
  for (const labels of [
    ["E commerce", "E-commerce", "eCommerce"],
    ["Programming  Languages", "programing language"],
    ["Computer Graphics", "Computer Grafics"],
    ["Data Structures & Algorithms", "Data Structure and Algorithm"],
    ["", undefined, "  "]
  ]) {
    const notes = labels.map(subject => ({ subject }));
    assert.equal(groupSubjects(notes).groups.size, 1, labels.join(", "));
  }
});

test("different courses, codes, numbers, labs and programming languages stay distinct", () => {
  const labels = ["Computer Networks", "Computer Networks Lab", "Computer Security",
    "Physics I", "Physics II", "Math 1", "Math 2", "C", "C++", "C#", "AI", "ML",
    "Image Processing", "Natural Language Processing", "CS101", "CS102"];
  assert.equal(groupSubjects(labels.map(subject => ({ subject }))).groups.size, labels.length);
});
