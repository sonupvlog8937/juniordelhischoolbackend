const mongoose = require("mongoose");
const FeeSchedule = require("../model/studentFee/feeSchedule.model");
const FeeTerm = require("../model/studentFee/feeTerm.model");
const FeeRebateRule = require("../model/studentFee/feeRebateRule.model");
const FeeGroupAssignment = require("../model/studentFee/feeGroupAssignment.model");
const { FeeBackDue, FeePromoteBackDue } = require("../model/studentFee/feeBackDue.model");
const FeeAdjustment = require("../model/studentFee/feeAdjustment.model");
const FeeReminder = require("../model/studentFee/feeReminder.model");
const { FeeDemandNotice, FeeDemandTermwise } = require("../model/studentFee/feeDemand.model");
const FeePromoteStructure = require("../model/studentFee/feePromote.model");
const FeeType = require("../model/feeCollections/feeType.model");
const FeeGroup = require("../model/feeCollections/feeGroup.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const School = require("../model/role/school.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { getAcademicSession } = require("../utils/academicSession");
const { sortByRollAsc } = require("../utils/studentRollSort");
const FeePayment = require("../model/feeCollections/feePayment.model");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
const {
  normalizeTermKey,
  formatIsoDate,
  parseOptionalDate,
  getSessionMonthTerms,
  shiftDateBetweenSessions,
  inferFrequencyFromCells,
  formatSchoolInfo,
  buildClassScheduleMatrix,
} = require("../utils/feeScheduleBuilder");

const escapeRegex = (str) => String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const SYSTEM_FEE_TYPES = [
  { name: "Back Dues", feeCode: "SYS_BACK_DUES", description: "Back Dues", order: 1 },
  { name: "Transport", feeCode: "SYS_TRANSPORT", description: "Transport", order: 2 },
  { name: "Hostel", feeCode: "SYS_HOSTEL", description: "Hostel", order: 3 },
];

const SYSTEM_FEE_TYPE_ORDER = new Map(
  SYSTEM_FEE_TYPES.map((s) => [s.name.toLowerCase(), s.order])
);

const isBuiltInSystemFeeType = (doc) =>
  Boolean(doc?.isSystem) || SYSTEM_FEE_TYPE_ORDER.has(String(doc?.name || "").trim().toLowerCase());

const ensureSystemFeeTypes = async (school) => {
  const existing = await FeeType.find({
    school,
    name: { $in: SYSTEM_FEE_TYPES.map((s) => new RegExp(`^${escapeRegex(s.name)}$`, "i")) },
  }).lean();

  const byLower = new Map(existing.map((e) => [String(e.name || "").trim().toLowerCase(), e]));

  for (const sys of SYSTEM_FEE_TYPES) {
    const found = byLower.get(sys.name.toLowerCase());
    if (found) {
      if (!found.isSystem || found.isActive === false) {
        await FeeType.updateOne(
          { _id: found._id },
          {
            $set: {
              isSystem: true,
              isActive: true,
              description: found.description || sys.description,
            },
          }
        );
      }
    } else {
      try {
        await FeeType.create({
          school,
          name: sys.name,
          feeCode: sys.feeCode,
          description: sys.description,
          isActive: true,
          isSystem: true,
        });
      } catch (err) {
        if (err.code !== 11000) throw err;
      }
    }
  }
};

const generateUniqueFeeCode = async (school, name, excludeId = null) => {
  const base =
    String(name || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 24) || "FEE_TYPE";

  let candidate = base;
  let suffix = 2;
  while (suffix < 100) {
    const query = { school, feeCode: new RegExp(`^${escapeRegex(candidate)}$`, "i") };
    if (excludeId) query._id = { $ne: excludeId };
    const exists = await FeeType.findOne(query).select("_id").lean();
    if (!exists) return candidate;
    candidate = `${base}_${suffix++}`;
  }
  return `${base}_${Date.now().toString().slice(-4)}`;
};

// resource name -> mongoose model. `type` and `group` reuse the canonical
// FeeType/FeeGroup collections so student-fee pages and fee-collection stay in sync.
const MODELS = {
  "schedule-class-wise": FeeSchedule,
  term: FeeTerm,
  type: FeeType,
  "rebate-rules": FeeRebateRule,
  group: FeeGroup,
  "multi-group-assign": FeeGroupAssignment,
  "back-dues": FeeBackDue,
  "adjustment-approvals": FeeAdjustment,
  reminder: FeeReminder,
  "demand-notice": FeeDemandNotice,
  "demand-notice-termwise": FeeDemandTermwise,
  "promote-structure": FeePromoteStructure,
  "promote-back-dues": FeePromoteBackDue,
};

const resources = new Set(Object.keys(MODELS));
const schoolId = (req) => req.user?.schoolId || req.user?.school;

// FeeType/FeeGroup use `isActive` boolean instead of `status` string
const usesIsActive = (Model) => Model === FeeType || Model === FeeGroup;

const sanitize = (body = {}) => {
  const data = { ...body };
  delete data._id;
  delete data.__v;
  delete data.school;
  delete data.createdBy;
  delete data.createdAt;
  delete data.updatedAt;
  delete data.id;
  return data;
};

const normalizeDoc = (doc, Model) => {
  if (!doc) return doc;
  const plain = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  if (usesIsActive(Model) && plain.status === undefined) {
    plain.status = plain.isActive === false ? "Inactive" : "Active";
  }
  return plain;
};

const applyStatusField = (data, Model) => {
  if (!usesIsActive(Model)) return data;
  const next = { ...data };
  if (typeof next.status === "string") {
    next.isActive = next.status !== "Inactive";
  }
  delete next.status;
  return next;
};

const handleError = (res, error, fallback) => {
  if (error.code === 11000) {
    return res.status(400).json({ success: false, message: "A record with these details already exists" });
  }
  return res.status(500).json({ success: false, message: fallback, error: error.message });
};

const loadClassSchedulePayload = async ({ school, session, classId, section = "" }) => {
  const cleanSession = String(session || "").trim();
  const cleanSection = String(section || "").trim();

  if (!cleanSession) {
    const err = new Error("Academic session is required");
    err.status = 400;
    throw err;
  }
  if (!classId || !mongoose.Types.ObjectId.isValid(classId)) {
    const err = new Error("A valid class is required");
    err.status = 400;
    throw err;
  }

  const [classDoc, schoolDoc, sessionTerms, sessionDocs] = await Promise.all([
    Class.findOne({ _id: classId, school }).select("_id class_text class_num").lean(),
    School.findById(school)
      .select("school_name shortName address city state pincode phone officeNo helpNo email websiteAddress affiliationNo school_image")
      .lean(),
    FeeTerm.find({ school, session: cleanSession, status: "Active" })
      .sort({ order: 1, startDate: 1, name: 1 })
      .lean(),
    MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
      .select("name data")
      .lean(),
  ]);

  if (!classDoc) {
    const err = new Error("Class not found for this school");
    err.status = 404;
    throw err;
  }

  const sessionDoc =
    sessionDocs.find((d) => {
      const n = String(d.name || d.data?.sessionName || d.data?.name || "").trim();
      return n.toLowerCase() === cleanSession.toLowerCase();
    }) || null;

  let feeTerms = sessionTerms;
  if (!feeTerms.length) {
    feeTerms = await FeeTerm.find({ school, status: "Active" })
      .sort({ order: 1, startDate: 1, name: 1 })
      .lean();
  }

  const classMatchers = [{ classId: classDoc._id }];
  if (classDoc.class_text) {
    classMatchers.push({ classId: null, className: classDoc.class_text });
  }

  const scheduleFilter = {
    school,
    session: cleanSession,
    status: "Active",
    $or: classMatchers,
  };
  if (cleanSection) {
    scheduleFilter.section = { $in: [cleanSection, "", null] };
  }

  const schedules = await FeeSchedule.find(scheduleFilter).sort({ feeType: 1, createdAt: 1 }).lean();

  return buildClassScheduleMatrix({
    session: cleanSession,
    sessionDoc,
    classDoc,
    section: cleanSection,
    schoolDoc,
    feeTerms,
    schedules,
  });
};

module.exports = {
  listResources: (req, res) => {
    res.json({ success: true, data: [...resources] });
  },

  summary: async (req, res) => {
    try {
      const school = schoolId(req);
      const entries = await Promise.all(
        Object.entries(MODELS).map(async ([resource, Model]) => {
          const [total, active, pending] = await Promise.all([
            Model.countDocuments({ school }),
            Model.countDocuments({ school, $or: [{ status: "Active" }, { isActive: true }] }),
            Model.countDocuments({ school, status: { $in: ["Pending", "Draft", "Issued", "Scheduled"] } }),
          ]);
          return [resource, { total, active, pending }];
        })
      );
      res.json({ success: true, data: Object.fromEntries(entries) });
    } catch (error) {
      handleError(res, error, "Unable to load fee summary");
    }
  },

  options: async (req, res) => {
    try {
      const school = schoolId(req);
      const [
        classes,
        sections,
        students,
        feeTypes,
        feeGroups,
        terms,
        sessionConfigs,
        scheduleSessions,
        termSessions,
        backDueSessions,
        promotedToSessions,
        scheduleCountsRaw,
        schoolDoc,
      ] = await Promise.all([
        Class.find({ school }).sort({ class_num: 1, class_text: 1 }).select("_id class_text class_num").lean(),
        Section.find({ school, active: { $ne: false } }).sort({ position: 1, name: 1 }).select("_id name").lean(),
        StudentAdmission.find({ school })
          .select("firstName lastName admissionNo rollNumber class section")
          .populate("class", "class_text class_num")
          .lean(),
        FeeType.find({ school, isActive: { $ne: false } }).sort({ name: 1 }).select("_id name feeCode").lean(),
        FeeGroup.find({ school, isActive: { $ne: false } }).sort({ name: 1 }).select("_id name").lean(),
        FeeTerm.find({ school, status: "Active" }).sort({ order: 1, startDate: 1, name: 1 }).select("name session order dueDate startDate endDate").lean(),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } }).sort({ createdAt: -1 }).lean(),
        FeeSchedule.distinct("session", { school }),
        FeeTerm.distinct("session", { school }),
        FeeBackDue.distinct("session", { school }),
        FeePromoteBackDue.distinct("toSession", { school }),
        FeeSchedule.aggregate([
          {
            $match: {
              school: mongoose.Types.ObjectId.isValid(school) ? new mongoose.Types.ObjectId(String(school)) : school,
              status: "Active",
            },
          },
          { $group: { _id: { session: "$session", classId: "$classId", className: "$className" }, count: { $sum: 1 } } },
        ]),
        School.findById(school)
          .select("school_name shortName address city state pincode phone officeNo helpNo email websiteAddress affiliationNo school_image")
          .lean(),
      ]);

      // Build sessions strictly from DB (MasterConfiguration → session, plus any sessions with saved fee records).
      // Only fall back to computed academic session if DB has zero session entries.
      const sessionMap = new Map();
      let defaultSession = "";

      sessionConfigs.forEach((cfg) => {
        const name = String(cfg.name || cfg.data?.sessionName || cfg.data?.name || cfg.data?.session || "").trim();
        if (!name) return;
        const isCurrent = Boolean(cfg.data?.isCurrentSession || cfg.data?.isDefault || cfg.data?.isCurrent || cfg.data?.current);
        if (isCurrent && !defaultSession) defaultSession = name;
        if (!sessionMap.has(name)) {
          sessionMap.set(name, {
            id: String(cfg._id),
            value: name,
            label: name,
            startDate: formatIsoDate(cfg.data?.startDate),
            endDate: formatIsoDate(cfg.data?.endDate),
            isCurrentSession: isCurrent,
            isDefault: isCurrent,
            fromDb: true,
          });
        }
      });

      [...scheduleSessions, ...termSessions, ...backDueSessions, ...promotedToSessions].forEach((s) => {
        const clean = String(s || "").trim();
        if (clean && !sessionMap.has(clean)) {
          sessionMap.set(clean, {
            id: null,
            value: clean,
            label: clean,
            startDate: "",
            endDate: "",
            isCurrentSession: false,
            isDefault: false,
            fromDb: true,
          });
        }
      });

      const sessionsFromDb = sessionMap.size > 0;
      if (!sessionsFromDb) {
        const current = getAcademicSession();
        sessionMap.set(current, {
          id: null,
          value: current,
          label: current,
          startDate: "",
          endDate: "",
          isCurrentSession: true,
          isDefault: true,
          fromDb: false,
        });
      }

      const sessionsList = [...sessionMap.values()].sort((a, b) => {
        if (a.isCurrentSession !== b.isCurrentSession) return a.isCurrentSession ? -1 : 1;
        if (a.startDate && b.startDate && a.startDate !== b.startDate) return b.startDate.localeCompare(a.startDate);
        return b.value.localeCompare(a.value);
      });

      if (!defaultSession) {
        defaultSession = sessionsList[0]?.value || getAcademicSession();
        if (sessionsList[0]) sessionsList[0].isDefault = true;
      }

      // Build map of configured fee-head counts per session -> classId (and className fallback)
      const scheduleCoverage = {};
      scheduleCountsRaw.forEach((entry) => {
        const sess = entry._id?.session;
        if (!sess) return;
        if (!scheduleCoverage[sess]) scheduleCoverage[sess] = {};
        if (entry._id?.classId) {
          const cid = String(entry._id.classId);
          scheduleCoverage[sess][cid] = (scheduleCoverage[sess][cid] || 0) + entry.count;
        } else if (entry._id?.className) {
          const matched = classes.find((c) => c.class_text === entry._id.className);
          if (matched) {
            const cid = String(matched._id);
            scheduleCoverage[sess][cid] = (scheduleCoverage[sess][cid] || 0) + entry.count;
          }
        }
      });

      const mergedSections = [];
      const seenSec = new Set();
      [
        ...sections.map((s) => String(s.name || "").trim()),
        ...students.map((st) => String(st.section || "").trim()),
      ].forEach((sec) => {
        if (!sec) return;
        const key = sec.toUpperCase();
        if (seenSec.has(key)) return;
        seenSec.add(key);
        mergedSections.push({ value: sec, label: sec });
      });

      res.json({
        success: true,
        data: {
          classes: classes.map((c) => ({
            value: String(c._id),
            label: c.class_text || `Class ${c.class_num}`,
            classNum: c.class_num,
          })),
          sections: mergedSections,
          students: sortByRollAsc(students).slice(0, 1000).map((s) => ({
            value: String(s._id),
            label: `${s.firstName} ${s.lastName || ""}`.trim(),
            admissionNo: s.admissionNo,
            rollNumber: s.rollNumber || "",
            className: s.class?.class_text || "",
            section: s.section || "",
          })),
          feeTypes: feeTypes.map((t) => ({
            value: t.name,
            label: `${t.name}${t.feeCode ? ` (${t.feeCode})` : ""}`,
            name: t.name,
            feeCode: t.feeCode || "",
          })),
          feeGroups: feeGroups.map((g) => ({ value: g.name, label: g.name })),
          sessions: sessionsList,
          defaultSession,
          sessionsFromDb,
          terms: terms.map((t) => ({
            value: t.name,
            label: t.name,
            session: t.session || "",
            order: t.order || 0,
            dueDate: formatIsoDate(t.dueDate || t.endDate || t.startDate),
          })),
          scheduleCoverage,
          school: formatSchoolInfo(schoolDoc),
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load fee options");
    }
  },

  getClassSchedule: async (req, res) => {
    try {
      const school = schoolId(req);
      const { session, classId, section = "" } = req.query;
      const data = await loadClassSchedulePayload({ school, session, classId, section });
      res.json({ success: true, data });
    } catch (error) {
      if (error.status) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      handleError(res, error, "Unable to load class-wise fee schedule");
    }
  },

  getClassScheduleOverview: async (req, res) => {
    try {
      const school = schoolId(req);
      const cleanSession = String(req.query.session || "").trim();
      if (!cleanSession) {
        return res.status(400).json({ success: false, message: "Academic session is required" });
      }

      const [classes, sessionTerms, allSchedules, sessionDocs] = await Promise.all([
        Class.find({ school }).sort({ class_num: 1, class_text: 1 }).select("_id class_text class_num").lean(),
        FeeTerm.find({ school, session: cleanSession, status: "Active" })
          .sort({ order: 1, startDate: 1, name: 1 })
          .lean(),
        FeeSchedule.find({ school, session: cleanSession, status: "Active" })
          .sort({ feeType: 1, createdAt: 1 })
          .lean(),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
          .select("name data")
          .lean(),
      ]);

      const sessionDoc =
        sessionDocs.find((d) => {
          const n = String(d.name || d.data?.sessionName || d.data?.name || "").trim();
          return n.toLowerCase() === cleanSession.toLowerCase();
        }) || null;

      let feeTerms = sessionTerms;
      if (!feeTerms.length) {
        feeTerms = await FeeTerm.find({ school, status: "Active" })
          .sort({ order: 1, startDate: 1, name: 1 })
          .lean();
      }

      const classRows = classes.map((cls) => {
        const cid = String(cls._id);
        const classLabel = cls.class_text || `Class ${cls.class_num}`;
        const clsSchedules = allSchedules.filter(
          (s) => (s.classId && String(s.classId) === cid) || (!s.classId && s.className === classLabel)
        );
        const matrix = buildClassScheduleMatrix({
          session: cleanSession,
          sessionDoc,
          classDoc: cls,
          feeTerms,
          schedules: clsSchedules,
        });

        let peakTerm = null;
        matrix.terms.forEach((t) => {
          const amt = matrix.termTotals[t.key] || 0;
          if (amt > 0 && (!peakTerm || amt > peakTerm.amount)) {
            peakTerm = { term: t.name, amount: amt };
          }
        });

        return {
          classId: cid,
          className: classLabel,
          classNum: cls.class_num,
          configured: matrix.hasSchedule,
          feeHeadCount: matrix.rows.length,
          termCount: matrix.terms.length,
          annualTotal: matrix.grandTotal,
          peakTerm,
          feeHeads: matrix.rows.map((r) => ({ feeType: r.feeType, total: r.total, frequency: r.frequency })),
          updatedAt: matrix.meta.updatedAt,
        };
      });

      const configuredList = classRows.filter((c) => c.configured);
      const annualTotals = configuredList.map((c) => c.annualTotal);
      const avgAnnual = annualTotals.length
        ? Math.round(annualTotals.reduce((a, b) => a + b, 0) / annualTotals.length)
        : 0;

      res.json({
        success: true,
        data: {
          session: cleanSession,
          summary: {
            totalClasses: classRows.length,
            configuredClasses: configuredList.length,
            pendingClasses: classRows.length - configuredList.length,
            averageAnnualFee: avgAnnual,
            highestAnnualFee: annualTotals.length ? Math.max(...annualTotals) : 0,
            lowestAnnualFee: annualTotals.length ? Math.min(...annualTotals) : 0,
          },
          classes: classRows,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load all-classes fee schedule overview");
    }
  },

  clearClassSchedule: async (req, res) => {
    try {
      const school = schoolId(req);
      const session = String(req.query.session || req.body?.session || "").trim();
      const classId = req.query.classId || req.body?.classId;
      const section = String(req.query.section || req.body?.section || "").trim();

      if (!session || !classId || !mongoose.Types.ObjectId.isValid(classId)) {
        return res.status(400).json({ success: false, message: "Valid session and classId are required" });
      }

      const classDoc = await Class.findOne({ _id: classId, school }).select("_id class_text class_num").lean();
      if (!classDoc) {
        return res.status(404).json({ success: false, message: "Class not found for this school" });
      }

      const classLabel = classDoc.class_text || `Class ${classDoc.class_num}`;
      const filter = {
        school,
        session,
        $or: [{ classId: classDoc._id }, { classId: null, className: classLabel }],
      };
      if (section) filter.section = section;

      await FeeSchedule.deleteMany(filter);
      const fresh = await loadClassSchedulePayload({ school, session, classId: String(classDoc._id), section });

      res.json({
        success: true,
        message: `Cleared fee schedule for ${classLabel} (${session})`,
        data: fresh,
      });
    } catch (error) {
      handleError(res, error, "Unable to clear class-wise fee schedule");
    }
  },

  saveClassSchedule: async (req, res) => {
    try {
      const school = schoolId(req);
      const { session, classId, section = "", terms = [], rows = [], syncTermDueDates = true } = req.body || {};
      const cleanSession = String(session || "").trim();
      const cleanSection = String(section || "").trim();

      if (!cleanSession) {
        return res.status(400).json({ success: false, message: "Academic session is required" });
      }
      if (!classId || !mongoose.Types.ObjectId.isValid(classId)) {
        return res.status(400).json({ success: false, message: "A valid class is required" });
      }
      if (!Array.isArray(terms) || terms.length === 0) {
        return res.status(400).json({ success: false, message: "At least one fee term is required" });
      }
      if (!Array.isArray(rows)) {
        return res.status(400).json({ success: false, message: "Schedule rows must be an array" });
      }

      const classDoc = await Class.findOne({ _id: classId, school }).select("_id class_text class_num").lean();
      if (!classDoc) {
        return res.status(404).json({ success: false, message: "Class not found for this school" });
      }

      // Normalize & deduplicate terms
      const cleanTerms = [];
      const seenTermKeys = new Set();
      terms.forEach((t, idx) => {
        const name = String(t?.name || t?.label || "").trim();
        const key = normalizeTermKey(name);
        if (!key || seenTermKeys.has(key)) return;
        seenTermKeys.add(key);
        cleanTerms.push({
          key,
          name: name.toUpperCase(),
          termId: t?.termId && mongoose.Types.ObjectId.isValid(t.termId) ? t.termId : null,
          dueDate: parseOptionalDate(t?.dueDate),
          order: Number.isFinite(Number(t?.order)) && Number(t.order) > 0 ? Number(t.order) : idx + 1,
        });
      });

      if (!cleanTerms.length) {
        return res.status(400).json({ success: false, message: "At least one valid term name is required" });
      }

      // Validate rows (no duplicates, non-negative numbers)
      const seenFeeTypes = new Set();
      const cleanRows = [];
      for (const row of rows) {
        const feeType = String(row?.feeType || "").trim();
        if (!feeType) {
          return res.status(400).json({ success: false, message: "Every fee schedule row must have a Fee Type" });
        }
        const feeTypeKey = feeType.toUpperCase();
        if (seenFeeTypes.has(feeTypeKey)) {
          return res.status(400).json({ success: false, message: `Duplicate fee type "${feeType}" is not allowed` });
        }
        seenFeeTypes.add(feeTypeKey);

        const cells = row.cells && typeof row.cells === "object" ? row.cells : {};
        const normalizedCells = {};
        for (const t of cleanTerms) {
          const rawVal = cells[t.key] ?? cells[t.name] ?? 0;
          const numVal = rawVal === "" || rawVal === null || rawVal === undefined ? 0 : Number(rawVal);
          if (!Number.isFinite(numVal) || numVal < 0) {
            return res.status(400).json({
              success: false,
              message: `Invalid amount for ${feeType} (${t.name}). Amounts must be 0 or greater.`,
            });
          }
          normalizedCells[t.key] = Number(numVal.toFixed(2));
        }

        cleanRows.push({
          scheduleId: row.scheduleId && mongoose.Types.ObjectId.isValid(row.scheduleId) ? String(row.scheduleId) : null,
          feeType: feeTypeKey,
          feeGroup: String(row.feeGroup || "").trim(),
          frequency: row.frequency || inferFrequencyFromCells(normalizedCells, cleanTerms),
          cells: normalizedCells,
        });
      }

      // Sync FeeTerms for this session so due dates & term order persist across classes
      const termIdByKey = new Map();
      if (syncTermDueDates !== false) {
        const existingTerms = await FeeTerm.find({ school, session: cleanSession }).lean();
        const existingByKey = new Map(existingTerms.map((t) => [normalizeTermKey(t.name), t]));

        for (const t of cleanTerms) {
          const found = existingByKey.get(t.key);
          if (found) {
            termIdByKey.set(t.key, found._id);
            const updatePatch = { order: t.order, status: "Active" };
            if (t.dueDate) updatePatch.dueDate = t.dueDate;
            await FeeTerm.updateOne({ _id: found._id }, { $set: updatePatch });
          } else {
            const created = await FeeTerm.create({
              school,
              name: t.name,
              session: cleanSession,
              dueDate: t.dueDate || undefined,
              order: t.order,
              status: "Active",
              createdBy: req.user?.id || null,
            });
            termIdByKey.set(t.key, created._id);
          }
        }
      }

      // Find existing schedules for this class + session + section
      const classLabel = classDoc.class_text || `Class ${classDoc.class_num}`;
      const existingSchedules = await FeeSchedule.find({
        school,
        session: cleanSession,
        section: cleanSection,
        $or: [{ classId: classDoc._id }, { classId: null, className: classLabel }],
      }).lean();

      const existingById = new Map(existingSchedules.map((s) => [String(s._id), s]));
      const existingByType = new Map(existingSchedules.map((s) => [String(s.feeType || "").trim().toUpperCase(), s]));
      const keptIds = new Set();

      for (const row of cleanRows) {
        const installments = cleanTerms.map((t) => ({
          termId: termIdByKey.get(t.key) || t.termId || null,
          label: t.name,
          amount: row.cells[t.key] || 0,
          dueDate: t.dueDate || null,
          order: t.order,
        }));
        const totalAmount = Number(installments.reduce((sum, item) => sum + (item.amount || 0), 0).toFixed(2));
        const firstActiveInst = installments.find((item) => item.amount > 0 && item.dueDate) || installments.find((item) => item.dueDate);

        const docPayload = {
          school,
          classId: classDoc._id,
          className: classLabel,
          section: cleanSection,
          session: cleanSession,
          feeType: row.feeType,
          feeGroup: row.feeGroup,
          amount: totalAmount,
          frequency: ["Monthly", "Quarterly", "Half-Yearly", "Annually", "One-Time"].includes(row.frequency)
            ? row.frequency
            : "Monthly",
          dueDate: firstActiveInst?.dueDate || null,
          installments,
          status: "Active",
        };

        const targetExisting = (row.scheduleId && existingById.get(row.scheduleId)) || existingByType.get(row.feeType);
        if (targetExisting) {
          await FeeSchedule.updateOne({ _id: targetExisting._id, school }, { $set: docPayload });
          keptIds.add(String(targetExisting._id));
        } else {
          const created = await FeeSchedule.create({ ...docPayload, createdBy: req.user?.id || null });
          keptIds.add(String(created._id));
        }
      }

      // Remove deleted rows from this class schedule
      const idsToDelete = existingSchedules
        .map((s) => String(s._id))
        .filter((id) => !keptIds.has(id));
      if (idsToDelete.length) {
        await FeeSchedule.deleteMany({ _id: { $in: idsToDelete }, school });
      }

      const fresh = await loadClassSchedulePayload({
        school,
        session: cleanSession,
        classId: String(classDoc._id),
        section: cleanSection,
      });

      res.json({
        success: true,
        message: `Fee schedule saved for ${classLabel} (${cleanSession})`,
        data: fresh,
      });
    } catch (error) {
      handleError(res, error, "Unable to save class-wise fee schedule");
    }
  },

  copyClassSchedule: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        fromSession,
        fromClassId,
        toSession,
        toClassId,
        section = "",
        overwrite = true,
      } = req.body || {};

      const cleanFromSession = String(fromSession || "").trim();
      const cleanToSession = String(toSession || "").trim();
      const cleanSection = String(section || "").trim();

      if (!cleanFromSession || !cleanToSession) {
        return res.status(400).json({ success: false, message: "Source and target sessions are required" });
      }
      if (!mongoose.Types.ObjectId.isValid(fromClassId) || !mongoose.Types.ObjectId.isValid(toClassId)) {
        return res.status(400).json({ success: false, message: "Valid source and target classes are required" });
      }
      if (cleanFromSession === cleanToSession && String(fromClassId) === String(toClassId)) {
        return res.status(400).json({ success: false, message: "Source and target class/session cannot be identical" });
      }

      const [sourceClass, targetClass] = await Promise.all([
        Class.findOne({ _id: fromClassId, school }).select("_id class_text class_num").lean(),
        Class.findOne({ _id: toClassId, school }).select("_id class_text class_num").lean(),
      ]);

      if (!sourceClass || !targetClass) {
        return res.status(404).json({ success: false, message: "Source or target class not found" });
      }

      const sourceClassLabel = sourceClass.class_text || `Class ${sourceClass.class_num}`;
      const targetClassLabel = targetClass.class_text || `Class ${targetClass.class_num}`;

      const sourceSchedules = await FeeSchedule.find({
        school,
        session: cleanFromSession,
        status: "Active",
        $or: [{ classId: sourceClass._id }, { classId: null, className: sourceClassLabel }],
      }).lean();

      if (!sourceSchedules.length) {
        return res.status(404).json({
          success: false,
          message: `No active fee schedule found for ${sourceClassLabel} (${cleanFromSession})`,
        });
      }

      const targetExisting = await FeeSchedule.find({
        school,
        session: cleanToSession,
        section: cleanSection,
        $or: [{ classId: targetClass._id }, { classId: null, className: targetClassLabel }],
      }).lean();

      if (overwrite && targetExisting.length) {
        await FeeSchedule.deleteMany({ _id: { $in: targetExisting.map((d) => d._id) }, school });
      }

      const existingTypes = overwrite
        ? new Set()
        : new Set(targetExisting.map((d) => String(d.feeType || "").trim().toUpperCase()));

      let copiedCount = 0;
      for (const src of sourceSchedules) {
        const feeTypeKey = String(src.feeType || "").trim().toUpperCase();
        if (!feeTypeKey || existingTypes.has(feeTypeKey)) continue;

        const shiftedInstallments = (src.installments || []).map((inst) => ({
          termId: null,
          label: inst.label,
          amount: Number(inst.amount) || 0,
          dueDate: shiftDateBetweenSessions(inst.dueDate, cleanFromSession, cleanToSession),
          order: inst.order || 0,
        }));

        await FeeSchedule.create({
          school,
          classId: targetClass._id,
          className: targetClassLabel,
          section: cleanSection,
          session: cleanToSession,
          feeType: feeTypeKey,
          feeGroup: src.feeGroup || "",
          amount: Number(src.amount) || 0,
          frequency: src.frequency || "Annually",
          dueDate: shiftDateBetweenSessions(src.dueDate, cleanFromSession, cleanToSession),
          installments: shiftedInstallments,
          status: "Active",
          createdBy: req.user?.id || null,
        });
        copiedCount += 1;
      }

      const fresh = await loadClassSchedulePayload({
        school,
        session: cleanToSession,
        classId: String(targetClass._id),
        section: cleanSection,
      });

      res.json({
        success: true,
        message: copiedCount
          ? `Copied ${copiedCount} fee head(s) from ${sourceClassLabel} (${cleanFromSession}) to ${targetClassLabel} (${cleanToSession})`
          : `All fee heads from ${sourceClassLabel} already exist in ${targetClassLabel}`,
        data: fresh,
      });
    } catch (error) {
      handleError(res, error, "Unable to copy class-wise fee schedule");
    }
  },

  // ─── Dynamic Fee Term Management Endpoints ──────────────────────────────────
  listFeeTerms: async (req, res) => {
    try {
      const school = schoolId(req);
      const session = String(req.query.session || "").trim();
      const baseFilter = { school };
      if (session) baseFilter.session = session;

      const allTerms = await FeeTerm.find(baseFilter)
        .sort({ order: 1, startDate: 1, createdAt: 1 })
        .lean();

      const counts = {
        total: allTerms.length,
        active: allTerms.filter((t) => t.status !== "Inactive").length,
        inactive: allTerms.filter((t) => t.status === "Inactive").length,
        lateFeeAssigned: allTerms.filter((t) => t.lateFee?.enabled).length,
      };

      const statusParam = String(req.query.status || "").trim();
      const filtered =
        statusParam === "Active"
          ? allTerms.filter((t) => t.status !== "Inactive")
          : statusParam === "Inactive"
            ? allTerms.filter((t) => t.status === "Inactive")
            : allTerms;

      res.json({
        success: true,
        data: {
          session,
          counts,
          terms: filtered,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load fee terms");
    }
  },

  generateSessionFeeTerms: async (req, res) => {
    try {
      const school = schoolId(req);
      const cleanSession = String(req.body?.session || "").trim();
      const dueDay = Math.min(28, Math.max(1, parseInt(req.body?.dueDay || "10", 10) || 10));

      if (!cleanSession) {
        return res.status(400).json({ success: false, message: "Academic session is required" });
      }

      const [sessionDocs, existingTerms] = await Promise.all([
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } }).select("name data").lean(),
        FeeTerm.find({ school, session: cleanSession }).lean(),
      ]);

      const sessionDoc =
        sessionDocs.find((d) => {
          const n = String(d.name || d.data?.sessionName || d.data?.name || "").trim();
          return n.toLowerCase() === cleanSession.toLowerCase();
        }) || null;

      const monthTerms = getSessionMonthTerms(cleanSession, sessionDoc, dueDay);
      const existingKeys = new Set(existingTerms.map((t) => normalizeTermKey(t.name)));

      let createdCount = 0;
      for (const m of monthTerms) {
        if (existingKeys.has(m.key)) continue;
        await FeeTerm.create({
          school,
          name: m.name,
          session: cleanSession,
          startDate: parseOptionalDate(m.startDate),
          endDate: parseOptionalDate(m.endDate),
          dueDate: parseOptionalDate(m.dueDate),
          order: m.order,
          status: "Active",
          createdBy: req.user?.id || null,
        });
        createdCount += 1;
      }

      const fresh = await FeeTerm.find({ school, session: cleanSession })
        .sort({ order: 1, startDate: 1, createdAt: 1 })
        .lean();

      res.json({
        success: true,
        message: createdCount
          ? `Generated ${createdCount} fee term(s) for session ${cleanSession}`
          : `All ${monthTerms.length} session terms already exist for ${cleanSession}`,
        data: {
          session: cleanSession,
          createdCount,
          counts: {
            total: fresh.length,
            active: fresh.filter((t) => t.status !== "Inactive").length,
            inactive: fresh.filter((t) => t.status === "Inactive").length,
            lateFeeAssigned: fresh.filter((t) => t.lateFee?.enabled).length,
          },
          terms: fresh,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to generate session fee terms");
    }
  },

  toggleFeeTermStatus: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee term ID" });
      }

      const term = await FeeTerm.findOne({ _id: id, school });
      if (!term) {
        return res.status(404).json({ success: false, message: "Fee term not found" });
      }

      const requested = req.body?.status;
      const nextStatus =
        requested === "Active" || requested === "Inactive"
          ? requested
          : term.status === "Inactive"
            ? "Active"
            : "Inactive";

      term.status = nextStatus;
      await term.save();

      res.json({
        success: true,
        message: `${term.name} marked as ${nextStatus}`,
        data: term.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to update fee term status");
    }
  },

  assignTermLateFee: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee term ID" });
      }

      const term = await FeeTerm.findOne({ _id: id, school });
      if (!term) {
        return res.status(404).json({ success: false, message: "Fee term not found" });
      }

      const {
        type = "Fixed",
        amount,
        graceDays = 0,
        maxCap = 0,
        classIds = [],
        applyToUnpaid = true,
        remarks = "",
      } = req.body || {};

      const validTypes = ["Fixed", "PerDay", "Percentage"];
      const cleanType = validTypes.includes(type) ? type : "Fixed";
      const numericAmount = Number(amount);
      const numericGrace = Math.max(0, parseInt(graceDays, 10) || 0);
      const numericCap = Math.max(0, Number(maxCap) || 0);

      if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
        return res.status(400).json({ success: false, message: "Late fee amount must be greater than 0" });
      }

      const cleanClassIds = Array.isArray(classIds)
        ? classIds.filter((cid) => mongoose.Types.ObjectId.isValid(cid))
        : [];

      let affectedDues = 0;
      if (applyToUnpaid) {
        const termRegex = new RegExp(`\\b${escapeRegex(term.name)}\\b`, "i");
        const dueFilter = {
          school,
          status: { $in: ["Pending", "Partial"] },
          $or: [{ feeCode: termRegex }, { feeGroup: termRegex }, { note: termRegex }],
        };

        if (term.dueDate) {
          const dayStart = new Date(term.dueDate);
          dayStart.setUTCHours(0, 0, 0, 0);
          const dayEnd = new Date(term.dueDate);
          dayEnd.setUTCHours(23, 59, 59, 999);
          dueFilter.$or.push({ dueDate: { $gte: dayStart, $lte: dayEnd } });
        }

        if (cleanClassIds.length) {
          const studentsInClasses = await StudentAdmission.find({
            school,
            class: { $in: cleanClassIds },
          })
            .select("_id")
            .lean();
          dueFilter.student = { $in: studentsInClasses.map((s) => s._id) };
        }

        const pendingDues = await FeeCollection.find(dueFilter);
        const now = new Date();
        for (const due of pendingDues) {
          let fine = 0;
          if (cleanType === "Fixed") {
            fine = numericAmount;
          } else if (cleanType === "Percentage") {
            fine = Number((((Number(due.amount) || 0) * numericAmount) / 100).toFixed(2));
          } else if (cleanType === "PerDay") {
            const refDate = term.dueDate || due.dueDate;
            if (refDate) {
              const effectiveDue = new Date(refDate.getTime() + numericGrace * 86400000);
              const overdueDays = Math.max(0, Math.floor((now.getTime() - effectiveDue.getTime()) / 86400000));
              fine = overdueDays * numericAmount;
            }
          }
          if (numericCap > 0 && fine > numericCap) fine = numericCap;

          due.fineAmount = Number(fine.toFixed(2));
          due.balance = Math.max(
            0,
            Number(((Number(due.amount) || 0) - (Number(due.paidAmount) || 0) - (Number(due.discountAmount) || 0) + due.fineAmount).toFixed(2))
          );
          await due.save();
          affectedDues += 1;
        }
      }

      term.lateFee = {
        enabled: true,
        type: cleanType,
        amount: Number(numericAmount.toFixed(2)),
        graceDays: numericGrace,
        maxCap: Number(numericCap.toFixed(2)),
        classIds: cleanClassIds,
        remarks: String(remarks || "").trim(),
        assignedAt: new Date(),
        assignedCount: affectedDues,
      };
      await term.save();

      const labelStr =
        cleanType === "Percentage"
          ? `${numericAmount}%`
          : cleanType === "PerDay"
            ? `₹${numericAmount}/day`
            : `₹${numericAmount} fixed`;

      res.json({
        success: true,
        message: affectedDues
          ? `Late fee (${labelStr}) assigned to ${term.name} and applied to ${affectedDues} unpaid due(s)`
          : `Late fee (${labelStr}) assigned to ${term.name}`,
        data: { term: term.toObject(), affectedDues },
      });
    } catch (error) {
      handleError(res, error, "Unable to assign late fee to term");
    }
  },

  removeTermLateFee: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee term ID" });
      }

      const term = await FeeTerm.findOne({ _id: id, school });
      if (!term) {
        return res.status(404).json({ success: false, message: "Fee term not found" });
      }

      // Reset fineAmount on matching pending/partial FeeCollection dues
      const termRegex = new RegExp(`\\b${escapeRegex(term.name)}\\b`, "i");
      const dueFilter = {
        school,
        status: { $in: ["Pending", "Partial"] },
        fineAmount: { $gt: 0 },
        $or: [{ feeCode: termRegex }, { feeGroup: termRegex }, { note: termRegex }],
      };
      if (term.dueDate) {
        const dayStart = new Date(term.dueDate);
        dayStart.setUTCHours(0, 0, 0, 0);
        const dayEnd = new Date(term.dueDate);
        dayEnd.setUTCHours(23, 59, 59, 999);
        dueFilter.$or.push({ dueDate: { $gte: dayStart, $lte: dayEnd } });
      }

      const duesWithFine = await FeeCollection.find(dueFilter);
      let clearedDues = 0;
      for (const due of duesWithFine) {
        due.fineAmount = 0;
        due.balance = Math.max(
          0,
          Number(((Number(due.amount) || 0) - (Number(due.paidAmount) || 0) - (Number(due.discountAmount) || 0)).toFixed(2))
        );
        await due.save();
        clearedDues += 1;
      }

      term.lateFee = {
        enabled: false,
        type: "Fixed",
        amount: 0,
        graceDays: 0,
        maxCap: 0,
        classIds: [],
        remarks: "",
        assignedAt: null,
        assignedCount: 0,
      };
      await term.save();

      res.json({
        success: true,
        message: clearedDues
          ? `Late fee removed from ${term.name} (${clearedDues} pending due(s) updated)`
          : `Late fee removed from ${term.name}`,
        data: { term: term.toObject(), clearedDues },
      });
    } catch (error) {
      handleError(res, error, "Unable to remove late fee from term");
    }
  },

  purgeTermTransportFee: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee term ID" });
      }

      const term = await FeeTerm.findOne({ _id: id, school });
      if (!term) {
        return res.status(404).json({ success: false, message: "Fee term not found" });
      }

      const classIds = Array.isArray(req.body?.classIds)
        ? req.body.classIds.filter((cid) => mongoose.Types.ObjectId.isValid(cid))
        : [];
      const termKey = normalizeTermKey(term.name);
      const transportRegex = /transport|bus|conveyance/i;

      // 1. Zero out this term's installment inside Transport FeeSchedule entries
      const schFilter = { school, session: term.session, feeType: transportRegex };
      if (classIds.length) schFilter.classId = { $in: classIds };
      const transportSchedules = await FeeSchedule.find(schFilter);
      let schedulesUpdated = 0;
      for (const sch of transportSchedules) {
        let touched = false;
        if (Array.isArray(sch.installments) && sch.installments.length) {
          sch.installments = sch.installments.map((inst) => {
            if (normalizeTermKey(inst.label) === termKey && Number(inst.amount) > 0) {
              touched = true;
              return { ...inst.toObject(), amount: 0 };
            }
            return inst;
          });
          if (touched) {
            sch.amount = Number(sch.installments.reduce((sum, i) => sum + (Number(i.amount) || 0), 0).toFixed(2));
            await sch.save();
            schedulesUpdated += 1;
          }
        }
      }

      // 2. Remove completely unpaid (Pending, paidAmount === 0) transport dues for this term
      const termRegex = new RegExp(`\\b${escapeRegex(term.name)}\\b`, "i");
      const dueOr = [{ feeCode: termRegex }, { feeGroup: termRegex }, { note: termRegex }];
      if (term.dueDate) {
        const dayStart = new Date(term.dueDate);
        dayStart.setUTCHours(0, 0, 0, 0);
        const dayEnd = new Date(term.dueDate);
        dayEnd.setUTCHours(23, 59, 59, 999);
        dueOr.push({ dueDate: { $gte: dayStart, $lte: dayEnd } });
      }

      const colFilter = {
        school,
        status: "Pending",
        paidAmount: { $lte: 0 },
        $and: [
          { $or: [{ feeGroup: transportRegex }, { feeCode: transportRegex }] },
          { $or: dueOr },
        ],
      };

      if (classIds.length) {
        const studentsInClasses = await StudentAdmission.find({ school, class: { $in: classIds } })
          .select("_id")
          .lean();
        colFilter.student = { $in: studentsInClasses.map((s) => s._id) };
      }

      const delResult = await FeeCollection.deleteMany(colFilter);
      const purgedDues = delResult.deletedCount || 0;
      const totalAffected = schedulesUpdated + purgedDues;

      term.transportFeePurgedAt = new Date();
      term.transportFeePurgedCount = (term.transportFeePurgedCount || 0) + totalAffected;
      await term.save();

      res.json({
        success: true,
        message: totalAffected
          ? `Purged transport fee for ${term.name} (${schedulesUpdated} schedule(s) updated, ${purgedDues} unpaid due(s) removed)`
          : `Transport fee purge completed for ${term.name} (no unpaid transport dues found)`,
        data: { term: term.toObject(), schedulesUpdated, purgedDues },
      });
    } catch (error) {
      handleError(res, error, "Unable to purge transport fee for term");
    }
  },

  // ─── Dynamic Fee Type Management Endpoints ──────────────────────────────────
  listFeeTypes: async (req, res) => {
    try {
      const school = schoolId(req);
      await ensureSystemFeeTypes(school);

      const [rawTypes, scheduleUsage] = await Promise.all([
        FeeType.find({ school }).sort({ createdAt: 1 }).lean(),
        FeeSchedule.aggregate([
          {
            $match: {
              school: mongoose.Types.ObjectId.isValid(school) ? new mongoose.Types.ObjectId(String(school)) : school,
              status: "Active",
            },
          },
          { $group: { _id: { $toUpper: "$feeType" }, count: { $sum: 1 } } },
        ]),
      ]);

      const usageMap = new Map(scheduleUsage.map((u) => [String(u._id || ""), u.count || 0]));

      const normalized = rawTypes
        .map((doc) => {
          const isSystem = isBuiltInSystemFeeType(doc);
          return {
            ...normalizeDoc(doc, FeeType),
            isSystem,
            status: isSystem ? "Active" : doc.isActive === false ? "Inactive" : "Active",
            scheduleCount: usageMap.get(String(doc.name || "").trim().toUpperCase()) || 0,
          };
        })
        .sort((a, b) => {
          if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
          if (a.isSystem && b.isSystem) {
            return (
              (SYSTEM_FEE_TYPE_ORDER.get(a.name.toLowerCase()) || 99) -
              (SYSTEM_FEE_TYPE_ORDER.get(b.name.toLowerCase()) || 99)
            );
          }
          return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
        });

      const counts = {
        total: normalized.length,
        active: normalized.filter((t) => t.status !== "Inactive").length,
        inactive: normalized.filter((t) => t.status === "Inactive").length,
        system: normalized.filter((t) => t.isSystem).length,
        custom: normalized.filter((t) => !t.isSystem).length,
      };

      res.json({
        success: true,
        data: {
          counts,
          feeTypes: normalized,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load fee types");
    }
  },

  toggleFeeTypeStatus: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee type ID" });
      }

      const feeType = await FeeType.findOne({ _id: id, school });
      if (!feeType) {
        return res.status(404).json({ success: false, message: "Fee type not found" });
      }
      if (isBuiltInSystemFeeType(feeType)) {
        return res.status(400).json({
          success: false,
          message: `"${feeType.name}" is a built-in system fee type and cannot be deactivated`,
        });
      }

      const requested = req.body?.status;
      const nextActive =
        requested === "Active"
          ? true
          : requested === "Inactive"
            ? false
            : feeType.isActive === false;

      feeType.isActive = nextActive;
      await feeType.save();

      const plain = {
        ...normalizeDoc(feeType, FeeType),
        isSystem: false,
        status: nextActive ? "Active" : "Inactive",
      };

      res.json({
        success: true,
        message: `${feeType.name} marked as ${plain.status}`,
        data: plain,
      });
    } catch (error) {
      handleError(res, error, "Unable to update fee type status");
    }
  },

  // ─── Dynamic Fee Rebate Rules Management Endpoints ──────────────────────────
  listRebateRulesMeta: async (req, res) => {
    try {
      const school = schoolId(req);
      await ensureSystemFeeTypes(school);

      const [rules, rawFeeTypes, studentCategories, studentTypesDb, studentGenders, activeStudents] = await Promise.all([
        FeeRebateRule.find({ school }).sort({ createdAt: 1 }).lean(),
        FeeType.find({ school, isActive: { $ne: false } }).sort({ createdAt: 1 }).lean(),
        StudentAdmission.distinct("category", { school, isDisabled: { $ne: true } }),
        StudentAdmission.distinct("studentType", { school, isDisabled: { $ne: true }, studentType: { $nin: ["", "None"] } }),
        StudentAdmission.distinct("gender", { school, isDisabled: { $ne: true } }),
        StudentAdmission.find({ school, isDisabled: { $ne: true } }).select("category studentType gender").lean(),
      ]);

      // Build dynamic Fee Heads list (System heads first, then custom active heads)
      const feeHeads = rawFeeTypes
        .map((doc) => ({
          id: String(doc._id),
          value: doc.name,
          label: doc.name,
          isSystem: isBuiltInSystemFeeType(doc),
        }))
        .sort((a, b) => {
          if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
          if (a.isSystem && b.isSystem) {
            return (
              (SYSTEM_FEE_TYPE_ORDER.get(a.value.toLowerCase()) || 99) -
              (SYSTEM_FEE_TYPE_ORDER.get(b.value.toLowerCase()) || 99)
            );
          }
          return a.value.localeCompare(b.value);
        });

      // Dynamic Criteria Values (standard school values merged with DB distinct student values)
      const mergeUnique = (base, extras) => {
        const seen = new Set();
        const out = [];
        [...base, ...extras].forEach((val) => {
          const clean = String(val || "").trim();
          if (!clean) return;
          const lower = clean.toLowerCase();
          if (seen.has(lower)) return;
          seen.add(lower);
          out.push(clean);
        });
        return out;
      };

      const criteriaOptions = {
        "Student Type": mergeUnique(["General", "Staff's Kid", "RTE"], [...studentTypesDb, ...studentCategories]),
        Gender: mergeUnique(["Male", "Female"], studentGenders),
      };

      // Enrich rules with dynamic eligible student count from DB
      const enrichedRules = rules.map((r) => {
        const cType = r.criteriaType || "Student Type";
        const cVal = String(r.criteriaValue || "").trim().toLowerCase();
        let eligibleStudents = 0;
        if (cVal) {
          if (cType === "Gender") {
            eligibleStudents = activeStudents.filter(
              (s) => String(s.gender || "").trim().toLowerCase() === cVal
            ).length;
          } else {
            eligibleStudents = activeStudents.filter(
              (s) =>
                String(s.studentType || "").trim().toLowerCase() === cVal ||
                String(s.category || "").trim().toLowerCase() === cVal
            ).length;
          }
        }
        return {
          ...r,
          criteriaType: cType,
          criteriaValue: r.criteriaValue || "",
          feeHead: r.feeHead || r.feeType || "",
          rebateType: r.rebateType || "Percentage",
          status: r.status || "Active",
          eligibleStudents,
        };
      });

      const counts = {
        total: enrichedRules.length,
        active: enrichedRules.filter((r) => r.status !== "Inactive").length,
        inactive: enrichedRules.filter((r) => r.status === "Inactive").length,
        percentage: enrichedRules.filter((r) => r.rebateType === "Percentage").length,
        fixed: enrichedRules.filter((r) => r.rebateType === "Fixed Amount").length,
      };

      res.json({
        success: true,
        data: {
          counts,
          rules: enrichedRules,
          feeHeads,
          criteriaTypes: ["Student Type", "Gender"],
          criteriaOptions,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load fee rebate rules");
    }
  },

  toggleRebateRuleStatus: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid rebate rule ID" });
      }

      const rule = await FeeRebateRule.findOne({ _id: id, school });
      if (!rule) {
        return res.status(404).json({ success: false, message: "Fee rebate rule not found" });
      }

      const requested = req.body?.status;
      const nextStatus =
        requested === "Active" || requested === "Inactive"
          ? requested
          : rule.status === "Inactive"
            ? "Active"
            : "Inactive";

      rule.status = nextStatus;
      await rule.save();

      res.json({
        success: true,
        message: `"${rule.name}" marked as ${nextStatus}`,
        data: rule.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to update rebate rule status");
    }
  },

  list: async (req, res) => {
    try {
      const Model = MODELS[req.params.resource];
      if (!Model) return res.status(400).json({ success: false, message: "Invalid student fee resource" });
      const records = await Model.find({ school: schoolId(req) }).sort({ createdAt: -1 }).lean();
      res.json({ success: true, data: records.map((r) => normalizeDoc(r, Model)) });
    } catch (error) {
      handleError(res, error, "Unable to load fee records");
    }
  },

  create: async (req, res) => {
    try {
      const Model = MODELS[req.params.resource];
      if (!Model) return res.status(400).json({ success: false, message: "Invalid student fee resource" });
      if (!req.body || typeof req.body !== "object") return res.status(400).json({ success: false, message: "Fee data is required" });
      const data = applyStatusField(sanitize(req.body), Model);
      if (Model === FeeTerm) {
        const cleanName = String(data.name || "").trim().toUpperCase();
        const cleanSession = String(data.session || "").trim();
        if (!cleanName || !cleanSession) {
          return res.status(400).json({ success: false, message: "Term Name and Session are required" });
        }
        const dup = await FeeTerm.findOne({
          school: schoolId(req),
          session: cleanSession,
          name: new RegExp(`^${escapeRegex(cleanName)}$`, "i"),
        }).lean();
        if (dup) {
          return res.status(400).json({ success: false, message: `Fee term "${cleanName}" already exists for ${cleanSession}` });
        }
        data.name = cleanName;
        if (!data.order) {
          const count = await FeeTerm.countDocuments({ school: schoolId(req), session: cleanSession });
          data.order = count + 1;
        }
      }
      if (Model === FeeType) {
        const cleanName = String(data.name || "").trim();
        if (!cleanName) {
          return res.status(400).json({ success: false, message: "Fee Type Name is required" });
        }
        const dup = await FeeType.findOne({
          school: schoolId(req),
          name: new RegExp(`^${escapeRegex(cleanName)}$`, "i"),
        }).lean();
        if (dup) {
          return res.status(400).json({ success: false, message: `Fee Type "${cleanName}" already exists` });
        }
        data.name = cleanName;
        data.description = String(data.description || "").trim();
        data.isSystem = false;
        if (!String(data.feeCode || "").trim()) {
          data.feeCode = await generateUniqueFeeCode(schoolId(req), cleanName);
        }
      }
      if (Model === FeeRebateRule) {
        const cleanName = String(data.name || "").trim();
        const criteriaType = String(data.criteriaType || "").trim();
        const criteriaValue = String(data.criteriaValue || "").trim();
        const rebateType = data.rebateType === "Fixed Amount" ? "Fixed Amount" : "Percentage";
        const numericVal = Number(data.value);
        if (!cleanName || !criteriaType || !criteriaValue) {
          return res.status(400).json({ success: false, message: "Rule Name, Criteria Type and Criteria Value are required" });
        }
        if (!Number.isFinite(numericVal) || numericVal <= 0) {
          return res.status(400).json({ success: false, message: "Rebate Value must be greater than 0" });
        }
        if (rebateType === "Percentage" && numericVal > 100) {
          return res.status(400).json({ success: false, message: "Percentage rebate cannot exceed 100%" });
        }
        const dup = await FeeRebateRule.findOne({
          school: schoolId(req),
          name: new RegExp(`^${escapeRegex(cleanName)}$`, "i"),
        }).lean();
        if (dup) {
          return res.status(400).json({ success: false, message: `Rebate rule "${cleanName}" already exists` });
        }
        const feeHead = String(data.feeHead ?? data.feeType ?? "").trim();
        data.name = cleanName;
        data.criteriaType = criteriaType;
        data.criteriaValue = criteriaValue;
        data.rebateType = rebateType;
        data.value = Number(numericVal.toFixed(2));
        data.feeHead = feeHead;
        data.feeType = feeHead;
        data.applicableTo = feeHead ? "Fee Type" : "All";
        data.status = data.status === "Inactive" ? "Inactive" : "Active";
      }
      const record = await Model.create({ school: schoolId(req), ...data, createdBy: req.user?.id });
      res.status(201).json({ success: true, data: normalizeDoc(record, Model), message: "Fee record created" });
    } catch (error) {
      handleError(res, error, "Unable to create fee record");
    }
  },

  update: async (req, res) => {
    try {
      const Model = MODELS[req.params.resource];
      if (!Model) return res.status(400).json({ success: false, message: "Invalid student fee resource" });
      const data = applyStatusField(sanitize(req.body), Model);
      if (Model === FeeType) {
        const existing = await FeeType.findOne({ _id: req.params.id, school: schoolId(req) }).lean();
        if (!existing) return res.status(404).json({ success: false, message: "Fee type not found" });
        if (isBuiltInSystemFeeType(existing)) {
          return res.status(400).json({ success: false, message: `"${existing.name}" is a built-in system fee type and cannot be edited` });
        }
        delete data.isSystem;
        if (data.name !== undefined) {
          const cleanName = String(data.name || "").trim();
          if (!cleanName) return res.status(400).json({ success: false, message: "Fee Type Name is required" });
          const dup = await FeeType.findOne({
            _id: { $ne: req.params.id },
            school: schoolId(req),
            name: new RegExp(`^${escapeRegex(cleanName)}$`, "i"),
          }).lean();
          if (dup) {
            return res.status(400).json({ success: false, message: `Fee Type "${cleanName}" already exists` });
          }
          data.name = cleanName;
        }
        if (data.description !== undefined) {
          data.description = String(data.description || "").trim();
        }
      }
      if (Model === FeeTerm && data.name) {
        data.name = String(data.name).trim().toUpperCase();
        if (data.session) {
          const dup = await FeeTerm.findOne({
            _id: { $ne: req.params.id },
            school: schoolId(req),
            session: String(data.session).trim(),
            name: new RegExp(`^${escapeRegex(data.name)}$`, "i"),
          }).lean();
          if (dup) {
            return res.status(400).json({ success: false, message: `Fee term "${data.name}" already exists for ${data.session}` });
          }
        }
      }
      if (Model === FeeRebateRule) {
        const cleanName = String(data.name || "").trim();
        const criteriaType = String(data.criteriaType || "").trim();
        const criteriaValue = String(data.criteriaValue || "").trim();
        const rebateType = data.rebateType === "Fixed Amount" ? "Fixed Amount" : "Percentage";
        const numericVal = Number(data.value);
        if (!cleanName || !criteriaType || !criteriaValue) {
          return res.status(400).json({ success: false, message: "Rule Name, Criteria Type and Criteria Value are required" });
        }
        if (!Number.isFinite(numericVal) || numericVal <= 0) {
          return res.status(400).json({ success: false, message: "Rebate Value must be greater than 0" });
        }
        if (rebateType === "Percentage" && numericVal > 100) {
          return res.status(400).json({ success: false, message: "Percentage rebate cannot exceed 100%" });
        }
        const dup = await FeeRebateRule.findOne({
          _id: { $ne: req.params.id },
          school: schoolId(req),
          name: new RegExp(`^${escapeRegex(cleanName)}$`, "i"),
        }).lean();
        if (dup) {
          return res.status(400).json({ success: false, message: `Rebate rule "${cleanName}" already exists` });
        }
        const feeHead = String(data.feeHead ?? data.feeType ?? "").trim();
        data.name = cleanName;
        data.criteriaType = criteriaType;
        data.criteriaValue = criteriaValue;
        data.rebateType = rebateType;
        data.value = Number(numericVal.toFixed(2));
        data.feeHead = feeHead;
        data.feeType = feeHead;
        data.applicableTo = feeHead ? "Fee Type" : "All";
      }
      const record = await Model.findOneAndUpdate(
        { _id: req.params.id, school: schoolId(req) },
        { $set: data },
        { new: true, runValidators: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Fee record not found" });
      res.json({ success: true, data: normalizeDoc(record, Model) });
    } catch (error) {
      handleError(res, error, "Unable to update fee record");
    }
  },

  // Fee overview: dues + collections + assignments in one shot (grs fee dashboard)
  overview: async (req, res) => {
    try {
      const school = schoolId(req);
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);

      const [pendingDues, partialDues, paidDues, todayCollected, monthCollected, sessionCollected, assignments, backDues, adjustmentsPending, demandsIssued] = await Promise.all([
        FeeCollection.countDocuments({ school, status: "Pending" }),
        FeeCollection.countDocuments({ school, status: "Partial" }),
        FeeCollection.countDocuments({ school, status: "Paid" }),
        FeePayment.aggregate([{ $match: { school, paymentDate: { $gte: today }, isReverted: false } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]),
        FeePayment.aggregate([{ $match: { school, paymentDate: { $gte: monthStart }, isReverted: false } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]),
        FeePayment.aggregate([{ $match: { school, isReverted: false } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]),
        FeeGroupAssignment.countDocuments({ school }),
        FeeBackDue.countDocuments({ school, status: { $ne: "Settled" } }),
        FeeAdjustment.countDocuments({ school, status: { $in: ["Pending", "Submitted"] } }),
        FeeDemandNotice.countDocuments({ school, status: { $in: ["Issued", "Sent", "Active"] } }),
      ]);

      res.json({
        success: true,
        data: {
          dues: { pending: pendingDues, partial: partialDues, paid: paidDues, outstanding: pendingDues + partialDues },
          collections: {
            today: todayCollected[0]?.total || 0, todayCount: todayCollected[0]?.count || 0,
            month: monthCollected[0]?.total || 0, monthCount: monthCollected[0]?.count || 0,
            session: sessionCollected[0]?.total || 0, sessionCount: sessionCollected[0]?.count || 0,
          },
          assignments,
          backDues,
          adjustmentsPending,
          demandsIssued,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load fee overview");
    }
  },

  remove: async (req, res) => {
    try {
      const Model = MODELS[req.params.resource];
      if (!Model) return res.status(400).json({ success: false, message: "Invalid student fee resource" });
      if (Model === FeeType) {
        const existing = await FeeType.findOne({ _id: req.params.id, school: schoolId(req) }).lean();
        if (!existing) return res.status(404).json({ success: false, message: "Fee record not found" });
        if (isBuiltInSystemFeeType(existing)) {
          return res.status(400).json({ success: false, message: `"${existing.name}" is a built-in system fee type and cannot be removed` });
        }
      }
      const record = await Model.findOneAndDelete({ _id: req.params.id, school: schoolId(req) });
      if (!record) return res.status(404).json({ success: false, message: "Fee record not found" });
      res.json({ success: true, data: record._id });
    } catch (error) {
      handleError(res, error, "Unable to remove fee record");
    }
  },
};
