const test = require("node:test");
const assert = require("node:assert/strict");
const {
  extractRollMeta,
  compareRollValues,
  compareByRollAsc,
  sortByRollAsc,
  sortStudentsByRollInMemory,
} = require("../utils/studentRollSort");

test("numeric roll numbers sort numerically ascending (1, 2, 03, 10, 12-A, 12-B, 100)", () => {
  const input = [
    { _id: "1", rollNumber: "100" },
    { _id: "2", rollNumber: "12-B" },
    { _id: "3", rollNumber: "10" },
    { _id: "4", rollNumber: "03" },
    { _id: "5", rollNumber: "2" },
    { _id: "6", rollNumber: "12-A" },
    { _id: "7", rollNumber: "1" },
  ];
  const sorted = sortByRollAsc(input).map((s) => s.rollNumber);
  assert.deepEqual(sorted, ["1", "2", "03", "10", "12-A", "12-B", "100"]);
});

test("blank, null, undefined, -, --, N/A, NA always sort to the bottom in asc AND desc", () => {
  const input = [
    { _id: "1", rollNumber: "" },
    { _id: "2", rollNumber: "10" },
    { _id: "3", rollNumber: "-" },
    { _id: "4", rollNumber: "2" },
    { _id: "5", rollNumber: "N/A" },
    { _id: "6", rollNumber: null },
    { _id: "7", rollNumber: "--" },
    { _id: "8", rollNumber: undefined },
    { _id: "9", rollNumber: "na" },
    { _id: "10", rollNumber: "1" },
    { _id: "11", rollNumber: "ABC" },
  ];

  const asc = sortByRollAsc(input);
  assert.deepEqual(asc.slice(0, 4).map((s) => s.rollNumber), ["1", "2", "10", "ABC"]);
  const ascMissing = asc.slice(4).map((s) => s._id);
  assert.equal(ascMissing.length, 7);
  assert.ok(asc.slice(4).every((s) => extractRollMeta(s).rank === 2));

  const desc = sortByRollAsc(input, { dir: -1 });
  assert.deepEqual(desc.slice(0, 4).map((s) => s.rollNumber), ["10", "2", "1", "ABC"]);
  assert.ok(desc.slice(4).every((s) => extractRollMeta(s).rank === 2));
});

test("supports rollNumber, rollNo, roll_number, roll, and nested student/member fields", () => {
  const input = [
    { _id: "1", rollNo: "15" },
    { _id: "2", roll_number: "3" },
    { _id: "3", roll: "8" },
    { _id: "4", student: { rollNumber: "1" } },
    { _id: "5", member: { roll_number: "12" } },
    { _id: "6", rollNumber: "2" },
    { _id: "7", data: { rollNo: "5" } },
    { _id: "8", student: { roll_number: "20" } },
  ];
  const sortedIds = sortByRollAsc(input).map((s) => s._id);
  assert.deepEqual(sortedIds, ["4", "6", "2", "7", "3", "5", "1", "8"]);
});

test("tie-breaks by numeric admissionNo, then student name, then _id", () => {
  const input = [
    { _id: "c", rollNumber: "5", admissionNo: "ADM-10", firstName: "Zara" },
    { _id: "a", rollNumber: "5", admissionNo: "ADM-2", firstName: "Bina" },
    { _id: "b", rollNumber: "5", admissionNo: "ADM-2", firstName: "Aman" },
    { _id: "d", rollNumber: "5", admissionNo: "ADM-2", firstName: "Aman" },
  ];
  const sortedIds = sortByRollAsc(input).map((s) => s._id);
  assert.deepEqual(sortedIds, ["b", "d", "a", "c"]);
});

test("sortStudentsByRollInMemory matches sortByRollAsc", () => {
  const docs = [
    { _id: "1", roll_number: "11", name: "K" },
    { _id: "2", roll_number: "", name: "Empty" },
    { _id: "3", roll_number: "2", name: "B" },
    { _id: "4", roll_number: "1", name: "A" },
  ];
  assert.deepEqual(
    sortStudentsByRollInMemory(docs).map((d) => d._id),
    sortByRollAsc(docs).map((d) => d._id)
  );
  assert.deepEqual(
    sortStudentsByRollInMemory(docs).map((d) => d._id),
    ["4", "3", "1", "2"]
  );
});

test("compareRollValues and compareByRollAsc handle direct values and objects", () => {
  assert.ok(compareRollValues("2", "10") < 0);
  assert.ok(compareRollValues("10", "2") > 0);
  assert.ok(compareRollValues("", "1") > 0);
  assert.ok(compareRollValues("-", "1", -1) > 0);
  assert.ok(compareByRollAsc({ rollNo: "3" }, { rollNo: "12" }) < 0);
});
