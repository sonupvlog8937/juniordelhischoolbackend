const ACADEMIC_MONTHS = [
  { name: "APRIL", aliases: ["APR", "APRIL"], month: 4, yearOffset: 0, order: 1 },
  { name: "MAY", aliases: ["MAY"], month: 5, yearOffset: 0, order: 2 },
  { name: "JUNE", aliases: ["JUN", "JUNE"], month: 6, yearOffset: 0, order: 3 },
  { name: "JULY", aliases: ["JUL", "JULY"], month: 7, yearOffset: 0, order: 4 },
  { name: "AUGUST", aliases: ["AUG", "AUGUST"], month: 8, yearOffset: 0, order: 5 },
  { name: "SEPTEMBER", aliases: ["SEP", "SEPT", "SEPTEMBER"], month: 9, yearOffset: 0, order: 6 },
  { name: "OCTOBER", aliases: ["OCT", "OCTOBER"], month: 10, yearOffset: 0, order: 7 },
  { name: "NOVEMBER", aliases: ["NOV", "NOVEMBER"], month: 11, yearOffset: 0, order: 8 },
  { name: "DECEMBER", aliases: ["DEC", "DECEMBER"], month: 12, yearOffset: 0, order: 9 },
  { name: "JANUARY", aliases: ["JAN", "JANUARY"], month: 1, yearOffset: 1, order: 10 },
  { name: "FEBRUARY", aliases: ["FEB", "FEBRUARY"], month: 2, yearOffset: 1, order: 11 },
  { name: "MARCH", aliases: ["MAR", "MARCH"], month: 3, yearOffset: 1, order: 12 },
];

const normalizeTermKey = (value) => String(value || "").trim().toUpperCase();

const parseSessionStartYear = (session) => {
  const match = String(session || "").match(/(\d{4})/);
  return match ? parseInt(match[1], 10) : new Date().getFullYear();
};

const pad2 = (n) => String(n).padStart(2, "0");

const formatIsoDate = (value) => {
  if (!value) return "";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim();
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};

const parseOptionalDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00.000Z` : trimmed;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

const findAcademicMonth = (termName) => {
  const key = normalizeTermKey(termName);
  return ACADEMIC_MONTHS.find((m) => m.name === key || m.aliases.includes(key)) || null;
};

const defaultDueDateForTerm = (termName, session, dayOfMonth = 10) => {
  const monthDef = findAcademicMonth(termName);
  if (!monthDef) return "";
  const startYear = parseSessionStartYear(session);
  const year = startYear + monthDef.yearOffset;
  return `${year}-${pad2(monthDef.month)}-${pad2(dayOfMonth)}`;
};

const MONTH_NAMES = [
  "JANUARY",
  "FEBRUARY",
  "MARCH",
  "APRIL",
  "MAY",
  "JUNE",
  "JULY",
  "AUGUST",
  "SEPTEMBER",
  "OCTOBER",
  "NOVEMBER",
  "DECEMBER",
];

const getDefaultAcademicTerms = (session, dayOfMonth = 10) => {
  const startYear = parseSessionStartYear(session);
  return ACADEMIC_MONTHS.map((m) => {
    const year = startYear + m.yearOffset;
    const maxDay = new Date(Date.UTC(year, m.month, 0)).getUTCDate();
    const dueDay = Math.min(dayOfMonth, maxDay);
    return {
      key: m.name,
      name: m.name,
      termId: null,
      startDate: `${year}-${pad2(m.month)}-01`,
      endDate: `${year}-${pad2(m.month)}-${pad2(maxDay)}`,
      dueDate: `${year}-${pad2(m.month)}-${pad2(dueDay)}`,
      order: m.order,
    };
  });
};

const getSessionMonthTerms = (session, sessionDoc = null, dayOfMonth = 10) => {
  const start = parseOptionalDate(sessionDoc?.data?.startDate);
  const end = parseOptionalDate(sessionDoc?.data?.endDate);
  if (!start || !end || end < start) {
    return getDefaultAcademicTerms(session, dayOfMonth);
  }

  const terms = [];
  const seen = new Set();
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  const endLimit = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
  let order = 1;

  while (cursor <= endLimit && terms.length < 18) {
    const year = cursor.getUTCFullYear();
    const monthIdx = cursor.getUTCMonth();
    const baseName = MONTH_NAMES[monthIdx];
    const name = seen.has(baseName) ? `${baseName} ${year}` : baseName;
    seen.add(name);
    const maxDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const day = Math.min(dayOfMonth, maxDay);
    terms.push({
      key: normalizeTermKey(name),
      name,
      termId: null,
      startDate: `${year}-${pad2(monthIdx + 1)}-01`,
      endDate: `${year}-${pad2(monthIdx + 1)}-${pad2(maxDay)}`,
      dueDate: `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`,
      order: order++,
    });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }

  return terms.length ? terms : getDefaultAcademicTerms(session, dayOfMonth);
};

const shiftDateBetweenSessions = (dateVal, fromSession, toSession) => {
  const parsed = parseOptionalDate(dateVal);
  if (!parsed) return null;
  const deltaYears = parseSessionStartYear(toSession) - parseSessionStartYear(fromSession);
  if (!deltaYears) return parsed;
  const shifted = new Date(parsed.getTime());
  shifted.setUTCFullYear(shifted.getUTCFullYear() + deltaYears);
  return shifted;
};

const distributeLegacyAmount = (amount, frequency, terms) => {
  const cells = {};
  terms.forEach((t) => {
    cells[t.key] = 0;
  });
  const numeric = Number(amount) || 0;
  if (!numeric || !terms.length) return cells;

  const freq = String(frequency || "Annually").toLowerCase();
  if (freq === "monthly") {
    terms.forEach((t) => {
      cells[t.key] = numeric;
    });
  } else if (freq === "quarterly") {
    const step = Math.max(1, Math.floor(terms.length / 4));
    for (let i = 0; i < terms.length && i < step * 4; i += step) {
      cells[terms[i].key] = numeric;
    }
  } else if (freq === "half-yearly" || freq === "half yearly") {
    cells[terms[0].key] = numeric;
    const mid = Math.floor(terms.length / 2);
    if (mid > 0 && terms[mid]) cells[terms[mid].key] = numeric;
  } else {
    cells[terms[0].key] = numeric;
  }
  return cells;
};

const inferFrequencyFromCells = (cells, terms) => {
  const nonZero = terms.map((t) => Number(cells[t.key]) || 0).filter((v) => v > 0);
  if (nonZero.length <= 1) return "One-Time";
  if (nonZero.length === terms.length && terms.length >= 6) return "Monthly";
  if (nonZero.length === 4) return "Quarterly";
  if (nonZero.length === 2) return "Half-Yearly";
  return "Monthly";
};

const formatSchoolInfo = (schoolDoc) => {
  if (!schoolDoc) return null;
  const savedAddress = String(schoolDoc.address || "").trim();
  const fallbackParts = [schoolDoc.city, schoolDoc.state, schoolDoc.pincode]
    .map((p) => String(p || "").trim())
    .filter(Boolean);
  return {
    name: schoolDoc.school_name || "",
    shortName: schoolDoc.shortName || "",
    address: savedAddress || fallbackParts.join(", "),
    phone: schoolDoc.phone || schoolDoc.officeNo || schoolDoc.helpNo || "",
    email: schoolDoc.email || "",
    website: schoolDoc.websiteAddress || "",
    affiliationNo: schoolDoc.affiliationNo || "",
    logo: schoolDoc.school_image || "",
  };
};

const buildClassScheduleMatrix = ({
  session,
  sessionDoc = null,
  classDoc,
  section = "",
  schoolDoc = null,
  feeTerms = [],
  schedules = [],
}) => {
  const termMap = new Map();

  // 1. Seed terms from configured FeeTerms (sorted by order, startDate, name)
  const sortedFeeTerms = [...(feeTerms || [])].sort((a, b) => {
    const orderDiff = (Number(a.order) || 0) - (Number(b.order) || 0);
    if (orderDiff !== 0) return orderDiff;
    const aStart = a.startDate ? new Date(a.startDate).getTime() : 0;
    const bStart = b.startDate ? new Date(b.startDate).getTime() : 0;
    if (aStart !== bStart) return aStart - bStart;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });

  sortedFeeTerms.forEach((ft, idx) => {
    const name = String(ft.name || "").trim();
    const key = normalizeTermKey(name);
    if (!key || termMap.has(key)) return;
    const resolvedDate =
      formatIsoDate(ft.dueDate) ||
      formatIsoDate(ft.endDate) ||
      formatIsoDate(ft.startDate) ||
      defaultDueDateForTerm(name, session);
    termMap.set(key, {
      key,
      name: name.toUpperCase(),
      termId: ft._id ? String(ft._id) : null,
      dueDate: resolvedDate,
      order: Number.isFinite(Number(ft.order)) && Number(ft.order) > 0 ? Number(ft.order) : idx + 1,
    });
  });

  // 2. If no FeeTerms exist yet and we either have no installments at all or any legacy
  //    recurring schedule (Monthly/Quarterly/Half-Yearly without explicit installments),
  //    seed the standard 12 academic months first so recurring fees distribute accurately.
  const hasAnyInstallments = (schedules || []).some(
    (s) => Array.isArray(s.installments) && s.installments.length > 0
  );
  const hasLegacyRecurring = (schedules || []).some((s) => {
    const hasInst = Array.isArray(s.installments) && s.installments.length > 0;
    const freq = String(s.frequency || "").toLowerCase();
    return !hasInst && Number(s.amount) > 0 && ["monthly", "quarterly", "half-yearly", "half yearly"].includes(freq);
  });

  const usingDefaultTerms = termMap.size === 0 && (!hasAnyInstallments || hasLegacyRecurring);
  if (usingDefaultTerms) {
    getSessionMonthTerms(session, sessionDoc).forEach((m) => {
      termMap.set(m.key, { ...m });
    });
  }

  // 3. Append any installment labels present on saved schedules so nothing is dropped
  const installmentDueOverrides = new Map();
  let extraOrder = termMap.size + 1;
  (schedules || []).forEach((sch) => {
    const list = Array.isArray(sch.installments) ? sch.installments : [];
    const sortedInst = [...list].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    sortedInst.forEach((inst) => {
      const label = String(inst.label || "").trim();
      const key = normalizeTermKey(label);
      if (!key) return;
      const instDue = formatIsoDate(inst.dueDate);
      if (instDue && !installmentDueOverrides.has(key)) {
        installmentDueOverrides.set(key, instDue);
      }
      if (!termMap.has(key)) {
        termMap.set(key, {
          key,
          name: label.toUpperCase(),
          termId: inst.termId ? String(inst.termId) : null,
          dueDate: instDue || defaultDueDateForTerm(label, session),
          order: Number(inst.order) || extraOrder++,
        });
      }
    });
  });

  const terms = [...termMap.values()]
    .map((t) => ({
      ...t,
      dueDate: installmentDueOverrides.get(t.key) || t.dueDate || "",
    }))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

  // 4. Build fee type rows
  const rowMap = new Map();
  let latestUpdatedAt = null;

  const sortedSchedules = [...(schedules || [])].sort((a, b) =>
    String(a.feeType || "").localeCompare(String(b.feeType || ""))
  );

  sortedSchedules.forEach((sch) => {
    const feeType = String(sch.feeType || "").trim();
    if (!feeType) return;
    const rowKey = feeType.toUpperCase();

    if (sch.updatedAt) {
      const ts = new Date(sch.updatedAt).getTime();
      if (!Number.isNaN(ts) && (!latestUpdatedAt || ts > latestUpdatedAt)) {
        latestUpdatedAt = ts;
      }
    }

    const rowCells = {};
    terms.forEach((t) => {
      rowCells[t.key] = 0;
    });

    const installments = Array.isArray(sch.installments) ? sch.installments : [];
    if (installments.length > 0) {
      installments.forEach((inst) => {
        const key = normalizeTermKey(inst.label);
        if (key in rowCells) {
          rowCells[key] = Number((rowCells[key] + (Number(inst.amount) || 0)).toFixed(2));
        }
      });
    } else {
      const distributed = distributeLegacyAmount(sch.amount, sch.frequency, terms);
      terms.forEach((t) => {
        rowCells[t.key] = distributed[t.key] || 0;
      });
    }

    if (rowMap.has(rowKey)) {
      const existing = rowMap.get(rowKey);
      existing.scheduleIds.push(String(sch._id));
      terms.forEach((t) => {
        existing.cells[t.key] = Number(((existing.cells[t.key] || 0) + (rowCells[t.key] || 0)).toFixed(2));
      });
    } else {
      rowMap.set(rowKey, {
        scheduleId: String(sch._id),
        scheduleIds: [String(sch._id)],
        feeType: feeType.toUpperCase(),
        rawFeeType: feeType,
        feeGroup: sch.feeGroup || "",
        frequency: sch.frequency || "Annually",
        status: sch.status || "Active",
        cells: rowCells,
        total: 0,
      });
    }
  });

  // 5. Compute row totals, column term totals, and grand total
  const termTotals = {};
  terms.forEach((t) => {
    termTotals[t.key] = 0;
  });

  let grandTotal = 0;
  const rows = [...rowMap.values()].map((row) => {
    let rowTotal = 0;
    terms.forEach((t) => {
      const val = Number(row.cells[t.key]) || 0;
      row.cells[t.key] = val;
      rowTotal += val;
      termTotals[t.key] = Number((termTotals[t.key] + val).toFixed(2));
    });
    row.total = Number(rowTotal.toFixed(2));
    grandTotal += row.total;
    return row;
  });

  grandTotal = Number(grandTotal.toFixed(2));

  const dueDates = terms
    .filter((t) => t.dueDate)
    .map((t) => ({ key: t.key, term: t.name, dueDate: t.dueDate }));

  return {
    session,
    classId: classDoc?._id ? String(classDoc._id) : "",
    className: classDoc?.class_text || (classDoc?.class_num !== undefined ? `Class ${classDoc.class_num}` : ""),
    section: section || "",
    hasSchedule: rows.length > 0,
    terms,
    rows,
    termTotals,
    grandTotal,
    dueDates,
    meta: {
      feeTypeCount: rows.length,
      termCount: terms.length,
      usingDefaultTerms,
      updatedAt: latestUpdatedAt ? new Date(latestUpdatedAt).toISOString() : null,
    },
    school: formatSchoolInfo(schoolDoc),
  };
};

module.exports = {
  ACADEMIC_MONTHS,
  normalizeTermKey,
  parseSessionStartYear,
  formatIsoDate,
  parseOptionalDate,
  defaultDueDateForTerm,
  getDefaultAcademicTerms,
  getSessionMonthTerms,
  shiftDateBetweenSessions,
  inferFrequencyFromCells,
  formatSchoolInfo,
  buildClassScheduleMatrix,
};
