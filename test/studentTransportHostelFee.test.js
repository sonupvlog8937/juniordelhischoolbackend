const test = require("node:test");
const assert = require("node:assert/strict");

const {
  stripParenSuffix,
  extractGroupIdFromNote,
  groupIdNoteRegex,
  isBackDueCollection,
  isPurgedTransport,
  isPurgedHostel,
  isNoAutoTransportHostel,
  resolveStudentTransportHostel,
  buildEffectiveGroupItems,
} = require("../utils/studentTransportHostelFee");

test("stripParenSuffix trims trailing fare/rent labels", () => {
  assert.equal(stripParenSuffix("Main Market (500)"), "Main Market");
  assert.equal(stripParenSuffix("AC Double (3500)"), "AC Double");
  assert.equal(stripParenSuffix("Bus Stop A"), "Bus Stop A");
  assert.equal(stripParenSuffix(""), "");
});

test("extractGroupIdFromNote and groupIdNoteRegex support both GROUP and FG tags", () => {
  const id = "507f1f77bcf86cd799439011";
  const noteGroup = `[GROUP:${id}] Session: 2026-27 | Class: 1 | Term: APRIL`;
  const noteFg = `[FG:${id}] Session: 2026-27 | Class: 1 | Term: APRIL`;

  assert.equal(extractGroupIdFromNote(noteGroup), id);
  assert.equal(extractGroupIdFromNote(noteFg), id);
  assert.equal(extractGroupIdFromNote("No tag here"), null);

  const rx = groupIdNoteRegex(id);
  assert.equal(rx.test(noteGroup), true);
  assert.equal(rx.test(noteFg), true);
  assert.equal(rx.test(`[GROUP:507f1f77bcf86cd799439099]`), false);
});

test("note flag helpers detect back dues, purged heads, and NO_AUTO_TH", () => {
  assert.equal(isBackDueCollection({ note: "[BACKDUE:2025-26]" }), true);
  assert.equal(isBackDueCollection({ feeGroup: "Back Dues", note: "" }), true);
  assert.equal(isBackDueCollection({ feeGroup: "FOR CLASS 1", note: "[GROUP:507f1f77bcf86cd799439011]" }), false);

  assert.equal(isPurgedTransport("[GROUP:x] [PURGED:TRANSPORT]"), true);
  assert.equal(isPurgedTransport("[GROUP:x]"), false);

  assert.equal(isPurgedHostel("[FG:x] [PURGED:HOSTEL]"), true);
  assert.equal(isPurgedHostel("[FG:x]"), false);

  assert.equal(isNoAutoTransportHostel("[FG:x] [NO_AUTO_TH]"), true);
  assert.equal(isNoAutoTransportHostel("[FG:x]"), false);
});

function makeLookup() {
  return {
    routeFareById: new Map([["r1", { fee: 900, label: "Route 1" }]]),
    stoppageById: new Map([
      ["s1", { stoppageId: "s1", stoppageName: "Station Road", routeName: "Route 1", fee: 650, label: "Station Road" }],
    ]),
    stoppageByName: new Map([
      ["station road", { stoppageId: "s1", stoppageName: "Station Road", routeName: "Route 1", fee: 650, label: "Station Road" }],
      ["city square", { stoppageId: "s2", stoppageName: "City Square", routeName: "Route 2", fee: 800, label: "City Square" }],
    ]),
    assignedTransportByStudent: new Map([
      ["stu-t", { fee: 500, stoppageId: "s1", stoppageName: "Station Road", routeName: "Route 1", label: "Station Road" }],
      ["adm:adm100", { fee: 750, stoppageId: "", stoppageName: "Gate Stop", routeName: "R2", label: "Gate Stop" }],
    ]),
    roomTypeById: new Map([
      ["rt1", { roomTypeId: "rt1", roomTypeName: "AC Sharing", fee: 4500, label: "AC Sharing" }],
    ]),
    roomTypeByName: new Map([
      ["ac sharing", { roomTypeId: "rt1", roomTypeName: "AC Sharing", fee: 4500, label: "AC Sharing" }],
      ["non-ac", { roomTypeId: "rt2", roomTypeName: "Non-AC", fee: 2500, label: "Non-AC" }],
    ]),
    roomByNumber: new Map([
      ["101", { fee: 3000, label: "101" }],
    ]),
    assignedHostelByStudent: new Map([
      ["stu-h", { fee: 4500, roomTypeId: "rt1", roomTypeName: "AC Sharing", label: "AC Sharing" }],
      ["stu-both", { fee: 2500, roomTypeId: "rt2", roomTypeName: "Non-AC", label: "Non-AC" }],
    ]),
  };
}

test("resolveStudentTransportHostel handles assigned resources, admission fields, legacy route, room, and neither", () => {
  const lookup = makeLookup();

  // Neither transport nor hostel
  const plain = resolveStudentTransportHostel({ _id: "stu-none", modeOfTransport: "Self" }, lookup);
  assert.deepEqual(plain, {
    transportEnabled: false,
    transportFee: 0,
    transportLabel: "",
    hostelEnabled: false,
    hostelFee: 0,
    hostelLabel: "",
  });

  // Assigned transport resource overrides stale value using live stoppage lookup
  const tOnly = resolveStudentTransportHostel({ _id: "stu-t" }, lookup);
  assert.equal(tOnly.transportEnabled, true);
  assert.equal(tOnly.transportFee, 500);
  assert.equal(tOnly.transportLabel, "Station Road");
  assert.equal(tOnly.hostelEnabled, false);
  assert.equal(tOnly.hostelFee, 0);

  // Assigned transport by admissionNo fallback
  const tAdm = resolveStudentTransportHostel({ _id: "stu-x", admissionNo: "ADM100" }, lookup);
  assert.equal(tAdm.transportFee, 750);
  assert.equal(tAdm.transportLabel, "Gate Stop");

  // StudentAdmission pickupPoint fallback
  const tPickup = resolveStudentTransportHostel(
    { _id: "stu-p", transportEnabled: true, pickupPoint: "City Square (800)" },
    lookup
  );
  assert.equal(tPickup.transportFee, 800);
  assert.equal(tPickup.transportLabel, "City Square");

  // Legacy TransportRoute fallback
  const tRoute = resolveStudentTransportHostel(
    { _id: "stu-r", transportEnabled: true, route: "r1" },
    lookup
  );
  assert.equal(tRoute.transportFee, 900);
  assert.equal(tRoute.transportLabel, "Route 1");

  // Assigned hostel resource
  const hOnly = resolveStudentTransportHostel({ _id: "stu-h" }, lookup);
  assert.equal(hOnly.transportEnabled, false);
  assert.equal(hOnly.hostelEnabled, true);
  assert.equal(hOnly.hostelFee, 4500);
  assert.equal(hOnly.hostelLabel, "AC Sharing");

  // StudentAdmission hostelRoomType fallback
  const hRt = resolveStudentTransportHostel(
    { _id: "stu-rt", hostelEnabled: true, hostelRoomType: "Non-AC (2500)" },
    lookup
  );
  assert.equal(hRt.hostelFee, 2500);
  assert.equal(hRt.hostelLabel, "Non-AC");

  // Hostel room number fallback
  const hRoom = resolveStudentTransportHostel(
    { _id: "stu-rm", hostelEnabled: true, roomNumber: "101" },
    lookup
  );
  assert.equal(hRoom.hostelFee, 3000);

  // Both transport and hostel
  const both = resolveStudentTransportHostel(
    { _id: "stu-both", transportEnabled: true, pickupPoint: "Station Road" },
    lookup
  );
  assert.equal(both.transportFee, 650);
  assert.equal(both.hostelFee, 2500);
});

test("buildEffectiveGroupItems adds transport/hostel without duplicating or overriding exclusions", () => {
  const baseGroup = [{ feeType: "Tuition Fee", amount: 2000 }];

  // Regular student
  const r1 = buildEffectiveGroupItems(baseGroup, { transportFee: 0, hostelFee: 0 });
  assert.equal(r1.totalAmount, 2000);
  assert.equal(r1.items.length, 1);
  assert.equal(r1.addedTransport, 0);
  assert.equal(r1.addedHostel, 0);

  // Transport only
  const r2 = buildEffectiveGroupItems(baseGroup, {
    transportFee: 600,
    transportLabel: "Stop A",
    hostelFee: 0,
  });
  assert.equal(r2.totalAmount, 2600);
  assert.equal(r2.addedTransport, 600);
  assert.equal(r2.items[1].source, "transport");
  assert.equal(r2.items[1].meta, "Stop A");

  // Hostel only
  const r3 = buildEffectiveGroupItems(baseGroup, {
    transportFee: 0,
    hostelFee: 3500,
    hostelLabel: "AC Room",
  });
  assert.equal(r3.totalAmount, 5500);
  assert.equal(r3.addedHostel, 3500);
  assert.equal(r3.items[1].source, "hostel");

  // Both
  const r4 = buildEffectiveGroupItems(baseGroup, {
    transportFee: 600,
    transportLabel: "Stop A",
    hostelFee: 3500,
    hostelLabel: "AC Room",
  });
  assert.equal(r4.totalAmount, 6100);
  assert.equal(r4.items.length, 3);

  // Do not duplicate if group already includes Transport or Hostel
  const alreadyHasBoth = [
    { feeType: "Tuition Fee", amount: 2000 },
    { feeType: "Bus Charge", amount: 500 },
    { feeType: "Hostel Fee", amount: 3000 },
  ];
  const r5 = buildEffectiveGroupItems(alreadyHasBoth, {
    transportFee: 600,
    hostelFee: 3500,
  });
  assert.equal(r5.totalAmount, 5500);
  assert.equal(r5.addedTransport, 0);
  assert.equal(r5.addedHostel, 0);

  // Respect purge / exclude flags
  const r6 = buildEffectiveGroupItems(
    baseGroup,
    { transportFee: 600, hostelFee: 3500 },
    { includeTransport: false, includeHostel: true }
  );
  assert.equal(r6.totalAmount, 5500);
  assert.equal(r6.addedTransport, 0);
  assert.equal(r6.addedHostel, 3500);
});
