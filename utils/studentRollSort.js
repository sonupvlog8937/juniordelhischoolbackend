/**
 * Numeric ordering for roll number strings (e.g. "1", "02", "12-A" -> first number run).
 * Blank / missing / "-" / "--" / "N/A" / "NA" roll numbers always sort to the bottom.
 */
const ROLL_SORT_OVERFLOW = 999999999;

/** $addFields: rollSortKey (double) from roll_number */
const rollSortKeyAddFields = {
  $addFields: {
    rollSortKey: {
      $convert: {
        input: {
          $let: {
            vars: {
              rf: {
                $regexFind: {
                  input: { $toString: { $ifNull: ["$roll_number", ""] } },
                  regex: /\d+/,
                },
              },
            },
            in: {
              $cond: [
                { $and: [{ $ne: ["$$rf", null] }, { $ne: ["$$rf.match", null] }] },
                "$$rf.match",
                { $toString: ROLL_SORT_OVERFLOW },
              ],
            },
          },
        },
        to: "double",
        onError: ROLL_SORT_OVERFLOW,
        onNull: ROLL_SORT_OVERFLOW,
      },
    },
  },
};

/**
 * Pipeline: match -> roll sort -> optional skip/limit -> populate class -> drop helper field.
 * @param {object} filterQuery - Mongo match (e.g. { school, student_class })
 * @param {number} skip
 * @param {number} limit
 * @param {boolean} hasPagination - if false, no skip/limit (return all matched, sorted)
 */
function buildStudentsSortedByRollPipeline(filterQuery, skip, limit, hasPagination) {
  const pipe = [{ $match: filterQuery }, rollSortKeyAddFields, { $sort: { rollSortKey: 1, roll_number: 1, _id: 1 } }];
  if (hasPagination) {
    pipe.push({ $skip: skip }, { $limit: limit });
  }
  pipe.push(
    {
      $lookup: {
        from: "classes",
        localField: "student_class",
        foreignField: "_id",
        as: "student_class",
      },
    },
    { $unwind: { path: "$student_class", preserveNullAndEmptyArrays: true } },
    { $project: { rollSortKey: 0 } }
  );
  return pipe;
}

const MISSING_ROLL_REGEX = /^(?:--?|n\/a|na)$/i;

function pickRawRollValue(itemOrVal) {
  if (itemOrVal === null || itemOrVal === undefined) return "";
  if (typeof itemOrVal !== "object") return itemOrVal;
  const candidates = [
    itemOrVal.rollNumber,
    itemOrVal.rollNo,
    itemOrVal.roll_number,
    itemOrVal.roll,
    itemOrVal.student?.rollNumber,
    itemOrVal.student?.rollNo,
    itemOrVal.student?.roll_number,
    itemOrVal.member?.roll_number,
    itemOrVal.applicant?.roll_number,
    itemOrVal.data?.rollNumber,
    itemOrVal.data?.rollNo,
  ];
  for (const c of candidates) {
    if (c !== null && c !== undefined && String(c).trim() !== "") {
      return c;
    }
  }
  return "";
}

function extractRollMeta(itemOrVal) {
  const v = pickRawRollValue(itemOrVal);
  const raw = String(v ?? "").trim();
  if (!raw || MISSING_ROLL_REGEX.test(raw)) {
    return { rank: 2, num: Number.POSITIVE_INFINITY, raw: "" };
  }
  const m = raw.match(/\d+/);
  if (m) {
    const n = Number.parseFloat(m[0]);
    if (Number.isFinite(n)) {
      return { rank: 0, num: n, raw };
    }
  }
  return { rank: 1, num: Number.POSITIVE_INFINITY, raw };
}

function compareRollValues(valA, valB, dir = 1) {
  const a = extractRollMeta(valA);
  const b = extractRollMeta(valB);
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.rank === 0 && a.num !== b.num) return (a.num - b.num) * dir;
  if (a.raw !== b.raw) {
    return a.raw.localeCompare(b.raw, undefined, { numeric: true, sensitivity: "base" }) * dir;
  }
  return 0;
}

function pickAdmissionNo(item) {
  if (!item || typeof item !== "object") return "";
  return String(item.admissionNo ?? item.admNo ?? item.student?.admissionNo ?? "").trim();
}

function pickStudentName(item) {
  if (!item || typeof item !== "object") return "";
  const fullFirstLast = [item.firstName, item.lastName].filter(Boolean).join(" ").trim();
  const nestedFirstLast = [item.student?.firstName, item.student?.lastName].filter(Boolean).join(" ").trim();
  return String(
    item.name ||
    item.studentName ||
    fullFirstLast ||
    nestedFirstLast ||
    item.student?.name ||
    item.label ||
    ""
  ).trim();
}

function compareAdmissionNo(a, b, dir = 1) {
  const metaA = extractRollMeta(pickAdmissionNo(a));
  const metaB = extractRollMeta(pickAdmissionNo(b));
  if (metaA.rank !== metaB.rank) return metaA.rank - metaB.rank;
  if (metaA.rank === 0 && metaA.num !== metaB.num) return (metaA.num - metaB.num) * dir;
  if (metaA.raw !== metaB.raw) {
    return metaA.raw.localeCompare(metaB.raw, undefined, { numeric: true, sensitivity: "base" }) * dir;
  }
  return 0;
}

function compareByRollAsc(a, b, { dir = 1, rollGetter } = {}) {
  const rollCmp = compareRollValues(
    rollGetter ? rollGetter(a) : a,
    rollGetter ? rollGetter(b) : b,
    dir
  );
  if (rollCmp !== 0) return rollCmp;

  const admCmp = compareAdmissionNo(a, b, 1);
  if (admCmp !== 0) return admCmp;

  const nameA = pickStudentName(a).toLowerCase();
  const nameB = pickStudentName(b).toLowerCase();
  if (nameA !== nameB) return nameA.localeCompare(nameB);

  return String(a?._id ?? a?.id ?? "").localeCompare(String(b?._id ?? b?.id ?? ""));
}

function sortByRollAsc(list = [], options = {}) {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => compareByRollAsc(a, b, options));
}

/** In-memory sort matching aggregation roll order (for find() results). */
function sortStudentsByRollInMemory(docs) {
  return sortByRollAsc(docs);
}

module.exports = {
  ROLL_SORT_OVERFLOW,
  rollSortKeyAddFields,
  buildStudentsSortedByRollPipeline,
  extractRollMeta,
  compareRollValues,
  compareByRollAsc,
  sortByRollAsc,
  sortStudentsByRollInMemory,
};
