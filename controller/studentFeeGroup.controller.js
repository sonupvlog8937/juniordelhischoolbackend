const mongoose = require("mongoose");
const StudentFeeGroup = require("../model/studentFee/studentFeeGroup.model");
const FeeTerm = require("../model/studentFee/feeTerm.model");
const FeeRebateRule = require("../model/studentFee/feeRebateRule.model");
const FeeType = require("../model/feeCollections/feeType.model");
const FeeGroup = require("../model/feeCollections/feeGroup.model");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
const Class = require("../model/class.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Student = require("../model/role/student.model");
const School = require("../model/role/school.model");
const FeeGroupAssignment = require("../model/studentFee/feeGroupAssignment.model");
const { FeeBackDue } = require("../model/studentFee/feeBackDue.model");
const StudentInfoActivity = require("../model/studentInfoActivity.model");
const TransportRoute = require("../model/transport.model");
const TransportResource = require("../model/transportResource.model");
const HostelResource = require("../model/hostelResource.model");
const {
  normalizeTermKey,
  parseOptionalDate,
  getSessionMonthTerms,
} = require("../utils/feeScheduleBuilder");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;
const escapeRegex = (str) => String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normalizeSectionToken = (val) =>
  String(val || "")
    .trim()
    .replace(/^section[\s:-]*/i, "")
    .trim()
    .toUpperCase();

const buildSchoolPrefix = (schoolDoc) => {
  const shortClean = String(schoolDoc?.shortName || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (shortClean) return shortClean;
  const words = String(schoolDoc?.school_name || "")
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9]/g, ""))
    .filter(Boolean);
  if (!words.length) return "STD";
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.map((w) => w[0]).join("").toUpperCase().slice(0, 5);
};

const formatDisplayUsername = (raw, admissionNo, schoolPrefix) => {
  const prefix = String(schoolPrefix || "STD").trim().toUpperCase();
  const base = String(raw || "").trim() || (admissionNo ? `${prefix}${admissionNo}` : "");
  const normalized = prefix && prefix !== "STD" && /^std(\d+)$/i.test(base)
    ? base.replace(/^std/i, prefix)
    : base;
  return normalized.toUpperCase();
};

const SYSTEM_FEE_TYPES = [
  { name: "Back Dues", feeCode: "SYS_BACK_DUES", description: "Back Dues", order: 1 },
  { name: "Transport", feeCode: "SYS_TRANSPORT", description: "Transport", order: 2 },
  { name: "Hostel", feeCode: "SYS_HOSTEL", description: "Hostel", order: 3 },
];
const SYSTEM_ORDER = new Map(SYSTEM_FEE_TYPES.map((s) => [s.name.toLowerCase(), s.order]));

const ensureSystemFeeTypes = async (school) => {
  const existing = await FeeType.find({
    school,
    name: { $in: SYSTEM_FEE_TYPES.map((s) => new RegExp(`^${escapeRegex(s.name)}$`, "i")) },
  }).lean();
  const byLower = new Map(existing.map((e) => [String(e.name || "").trim().toLowerCase(), e]));
  for (const sys of SYSTEM_FEE_TYPES) {
    if (!byLower.has(sys.name.toLowerCase())) {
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

const syncMasterFeeGroupName = async (school, name) => {
  const clean = String(name || "").trim();
  if (!clean) return;
  try {
    await FeeGroup.updateOne(
      { school, name: clean },
      { $setOnInsert: { school, name: clean, description: clean, isActive: true } },
      { upsert: true }
    );
  } catch (err) {
    if (err.code !== 11000) throw err;
  }
};

const normalizeItems = (items = []) => {
  if (!Array.isArray(items)) return { error: "Fee items must be an array" };
  const seen = new Set();
  const clean = [];
  for (const item of items) {
    const feeType = String(item?.feeType || "").trim();
    const num = Number(item?.amount);
    if (!feeType && (!num || Number.isNaN(num))) continue;
    if (!feeType) return { error: "Every fee row must have a Fee Type selected" };
    const key = feeType.toUpperCase();
    if (seen.has(key)) return { error: `Duplicate Fee Type "${feeType}" in fee breakdown` };
    if (!Number.isFinite(num) || num < 0) return { error: `Invalid fee amount for "${feeType}"` };
    seen.add(key);
    clean.push({
      feeTypeId: item?.feeTypeId && mongoose.Types.ObjectId.isValid(item.feeTypeId) ? item.feeTypeId : null,
      feeType,
      amount: Number(num.toFixed(2)),
    });
  }
  if (!clean.length) return { error: "Add at least one Fee Type and amount" };
  const totalAmount = Number(clean.reduce((s, i) => s + i.amount, 0).toFixed(2));
  return { items: clean, totalAmount };
};

const computeRebateForStudent = (student, items, activeRules) => {
  if (!activeRules.length || !items.length) return 0;
  const studentCategory = String(student?.category || "").trim().toLowerCase();
  const studentGender = String(student?.gender || "").trim().toLowerCase();

  let totalDiscount = 0;
  for (const item of items) {
    const itemName = String(item.feeType || "").trim().toLowerCase();
    let bestItemDiscount = 0;

    for (const rule of activeRules) {
      const cType = rule.criteriaType || "Student Type";
      const cVal = String(rule.criteriaValue || "").trim().toLowerCase();
      if (!cVal) continue;
      const matchesCriteria = cType === "Gender" ? studentGender === cVal : studentCategory === cVal;
      if (!matchesCriteria) continue;

      const ruleHead = String(rule.feeHead || rule.feeType || "").trim().toLowerCase();
      if (ruleHead && ruleHead !== itemName) continue;

      let disc = 0;
      if (rule.rebateType === "Fixed Amount") {
        disc = Math.min(item.amount, Number(rule.value) || 0);
      } else {
        disc = (item.amount * Math.min(100, Number(rule.value) || 0)) / 100;
      }
      if (disc > bestItemDiscount) bestItemDiscount = disc;
    }
    totalDiscount += bestItemDiscount;
  }

  return Number(totalDiscount.toFixed(2));
};

const groupTag = (groupId) => `[FG:${String(groupId)}]`;

const handleError = (res, error, fallback) => {
  if (error.code === 11000) {
    return res.status(400).json({ success: false, message: "A fee group with these details already exists" });
  }
  return res.status(500).json({ success: false, message: fallback, error: error.message });
};

module.exports = {
  // GET /api/student-fee/fee-groups
  listFeeGroups: async (req, res) => {
    try {
      const school = schoolId(req);
      const session = String(req.query.session || "").trim();
      const classId = String(req.query.classId || "").trim();
      const search = String(req.query.search || "").trim();

      await ensureSystemFeeTypes(school);

      const baseFilter = { school };
      if (session) baseFilter.session = session;

      const [allSessionGroups, classes, rawFeeTypes, dbTerms, sessionDocs] = await Promise.all([
        StudentFeeGroup.find(baseFilter).sort({ termOrder: 1, className: 1, name: 1, createdAt: 1 }).lean(),
        Class.find({ school }).sort({ class_num: 1, class_text: 1 }).select("_id class_text class_num").lean(),
        FeeType.find({ school, isActive: { $ne: false } }).sort({ createdAt: 1 }).lean(),
        session
          ? FeeTerm.find({ school, session, status: "Active" }).sort({ order: 1, startDate: 1, name: 1 }).lean()
          : FeeTerm.find({ school, status: "Active" }).sort({ order: 1, startDate: 1, name: 1 }).lean(),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } }).select("name data").lean(),
      ]);

      // Class coverage counts for this session
      const classCounts = {};
      allSessionGroups.forEach((g) => {
        const cid = String(g.classId);
        classCounts[cid] = (classCounts[cid] || 0) + 1;
      });

      // Filter groups by classId and search. When requireClass is true and no classId is selected, return empty list.
      const requireClass = String(req.query.requireClass || "") === "true";
      let filtered = [];
      if (!requireClass || (classId && mongoose.Types.ObjectId.isValid(classId))) {
        filtered = allSessionGroups;
        if (classId && mongoose.Types.ObjectId.isValid(classId)) {
          filtered = filtered.filter((g) => String(g.classId) === classId);
        }
        if (search) {
          const q = search.toLowerCase();
          filtered = filtered.filter((g) =>
            [g.name, g.feeTerm, g.className, ...(g.items || []).map((i) => i.feeType)]
              .join(" ")
              .toLowerCase()
              .includes(q)
          );
        }
      }

      const counts = {
        total: filtered.length,
        active: filtered.filter((g) => g.status !== "Inactive").length,
        inactive: filtered.filter((g) => g.status === "Inactive").length,
        assigned: filtered.filter((g) => (g.assignedCount || 0) > 0).length,
      };

      // Build feeTerms metadata (DB FeeTerm first, else derived from DB session dates)
      let feeTermsMeta = dbTerms.map((t, idx) => ({
        id: String(t._id),
        value: String(t.name || "").trim().toUpperCase(),
        label: String(t.name || "").trim().toUpperCase(),
        order: t.order || idx + 1,
        dueDate: t.dueDate || t.endDate || null,
      }));
      if (!feeTermsMeta.length && session) {
        const sessionDoc =
          sessionDocs.find(
            (d) =>
              String(d.name || d.data?.sessionName || d.data?.name || "")
                .trim()
                .toLowerCase() === session.toLowerCase()
          ) || null;
        feeTermsMeta = getSessionMonthTerms(session, sessionDoc).map((m) => ({
          id: null,
          value: m.name,
          label: m.name,
          order: m.order,
          dueDate: parseOptionalDate(m.dueDate),
        }));
      }

      // Build feeTypes metadata (System first, then custom)
      const feeTypesMeta = rawFeeTypes
        .map((doc) => ({
          id: String(doc._id),
          value: doc.name,
          label: doc.name,
          isSystem: Boolean(doc.isSystem) || SYSTEM_ORDER.has(String(doc.name || "").trim().toLowerCase()),
        }))
        .sort((a, b) => {
          if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
          if (a.isSystem && b.isSystem) {
            return (SYSTEM_ORDER.get(a.value.toLowerCase()) || 99) - (SYSTEM_ORDER.get(b.value.toLowerCase()) || 99);
          }
          return a.value.localeCompare(b.value);
        });

      res.json({
        success: true,
        data: {
          session,
          counts,
          classCounts,
          groups: filtered,
          meta: {
            classes: classes.map((c) => ({
              value: String(c._id),
              label: c.class_text || `Class ${c.class_num}`,
              classNum: c.class_num,
            })),
            feeTerms: feeTermsMeta,
            feeTypes: feeTypesMeta,
          },
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load fee groups");
    }
  },

  // POST /api/student-fee/fee-groups (Single Add)
  createFeeGroup: async (req, res) => {
    try {
      const school = schoolId(req);
      const { session, name, classId, feeTerm, items } = req.body || {};
      const cleanSession = String(session || "").trim();
      const cleanTerm = normalizeTermKey(feeTerm);

      if (!cleanSession) return res.status(400).json({ success: false, message: "Academic session is required" });
      if (!classId || !mongoose.Types.ObjectId.isValid(classId)) {
        return res.status(400).json({ success: false, message: "Please select a valid Class" });
      }
      if (!cleanTerm) return res.status(400).json({ success: false, message: "Please select a Fee Term" });

      const normalized = normalizeItems(items);
      if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });

      const [classDoc, termDoc] = await Promise.all([
        Class.findOne({ _id: classId, school }).select("_id class_text class_num").lean(),
        FeeTerm.findOne({ school, session: cleanSession, name: new RegExp(`^${escapeRegex(cleanTerm)}$`, "i") }).lean(),
      ]);
      if (!classDoc) return res.status(404).json({ success: false, message: "Selected class not found" });

      const classLabel = classDoc.class_text || `Class ${classDoc.class_num}`;
      const cleanName = String(name || "").trim() || `FOR ${classLabel.toUpperCase()}`;

      const dup = await StudentFeeGroup.findOne({
        school,
        session: cleanSession,
        classId: classDoc._id,
        feeTerm: cleanTerm,
        name: new RegExp(`^${escapeRegex(cleanName)}$`, "i"),
      }).lean();
      if (dup) {
        return res.status(400).json({
          success: false,
          message: `Fee group "${cleanName}" for ${classLabel} (${cleanTerm}) already exists`,
        });
      }

      const created = await StudentFeeGroup.create({
        school,
        session: cleanSession,
        name: cleanName,
        classId: classDoc._id,
        className: classLabel,
        feeTermId: termDoc?._id || null,
        feeTerm: cleanTerm,
        termOrder: termDoc?.order || 0,
        dueDate: termDoc?.dueDate || termDoc?.endDate || null,
        items: normalized.items,
        totalAmount: normalized.totalAmount,
        status: "Active",
        createdBy: req.user?.id || null,
      });

      await syncMasterFeeGroupName(school, cleanName);

      res.status(201).json({
        success: true,
        message: `Fee group "${cleanName}" (${cleanTerm}) created`,
        data: created.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to create fee group");
    }
  },

  // POST /api/student-fee/fee-groups/multi (Add Multi Fee Group)
  createMultiFeeGroups: async (req, res) => {
    try {
      const school = schoolId(req);
      const { session, name, classIds = [], feeTerms = [], items = [] } = req.body || {};
      const cleanSession = String(session || "").trim();

      if (!cleanSession) return res.status(400).json({ success: false, message: "Academic session is required" });

      const validClassIds = Array.isArray(classIds)
        ? [...new Set(classIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).map(String))]
        : [];
      const validTerms = Array.isArray(feeTerms)
        ? [...new Set(feeTerms.map((t) => normalizeTermKey(t)).filter(Boolean))]
        : [];

      if (!validClassIds.length) return res.status(400).json({ success: false, message: "Please select at least one Class" });
      if (!validTerms.length) return res.status(400).json({ success: false, message: "Please select at least one Fee Term" });

      const normalized = normalizeItems(items);
      if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });

      const [classDocs, termDocs] = await Promise.all([
        Class.find({ _id: { $in: validClassIds }, school }).select("_id class_text class_num").lean(),
        FeeTerm.find({ school, session: cleanSession }).lean(),
      ]);

      if (!classDocs.length) return res.status(404).json({ success: false, message: "No valid classes found" });

      const termByKey = new Map(termDocs.map((t) => [normalizeTermKey(t.name), t]));

      let createdCount = 0;
      let updatedCount = 0;
      const results = [];

      for (const cls of classDocs) {
        const classLabel = cls.class_text || `Class ${cls.class_num}`;
        const groupName = String(name || "").trim() || `FOR ${classLabel.toUpperCase()}`;
        await syncMasterFeeGroupName(school, groupName);

        for (let tIdx = 0; tIdx < validTerms.length; tIdx += 1) {
          const termKey = validTerms[tIdx];
          const termDoc = termByKey.get(termKey) || null;

          const existing = await StudentFeeGroup.findOne({
            school,
            session: cleanSession,
            classId: cls._id,
            feeTerm: termKey,
            name: new RegExp(`^${escapeRegex(groupName)}$`, "i"),
          });

          if (existing) {
            existing.items = normalized.items;
            existing.totalAmount = normalized.totalAmount;
            existing.feeTermId = termDoc?._id || existing.feeTermId;
            existing.termOrder = termDoc?.order || existing.termOrder || tIdx + 1;
            existing.dueDate = termDoc?.dueDate || termDoc?.endDate || existing.dueDate;
            existing.status = "Active";
            await existing.save();
            updatedCount += 1;
            results.push(existing.toObject());
          } else {
            const doc = await StudentFeeGroup.create({
              school,
              session: cleanSession,
              name: groupName,
              classId: cls._id,
              className: classLabel,
              feeTermId: termDoc?._id || null,
              feeTerm: termKey,
              termOrder: termDoc?.order || tIdx + 1,
              dueDate: termDoc?.dueDate || termDoc?.endDate || null,
              items: normalized.items,
              totalAmount: normalized.totalAmount,
              status: "Active",
              createdBy: req.user?.id || null,
            });
            createdCount += 1;
            results.push(doc.toObject());
          }
        }
      }

      res.status(201).json({
        success: true,
        message: `Saved ${results.length} fee group(s) (${createdCount} created, ${updatedCount} updated)`,
        data: { createdCount, updatedCount, groups: results },
      });
    } catch (error) {
      handleError(res, error, "Unable to create multi fee groups");
    }
  },

  // PUT /api/student-fee/fee-groups/:id
  updateFeeGroup: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee group ID" });
      }

      const group = await StudentFeeGroup.findOne({ _id: id, school });
      if (!group) return res.status(404).json({ success: false, message: "Fee group not found" });

      const { name, classId, feeTerm, items, status } = req.body || {};

      if (items !== undefined) {
        const normalized = normalizeItems(items);
        if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });
        group.items = normalized.items;
        group.totalAmount = normalized.totalAmount;
      }

      if (classId && mongoose.Types.ObjectId.isValid(classId)) {
        const cls = await Class.findOne({ _id: classId, school }).select("_id class_text class_num").lean();
        if (!cls) return res.status(404).json({ success: false, message: "Selected class not found" });
        group.classId = cls._id;
        group.className = cls.class_text || `Class ${cls.class_num}`;
      }

      if (feeTerm) {
        const cleanTerm = normalizeTermKey(feeTerm);
        const termDoc = await FeeTerm.findOne({
          school,
          session: group.session,
          name: new RegExp(`^${escapeRegex(cleanTerm)}$`, "i"),
        }).lean();
        group.feeTerm = cleanTerm;
        group.feeTermId = termDoc?._id || null;
        group.termOrder = termDoc?.order || group.termOrder;
        group.dueDate = termDoc?.dueDate || termDoc?.endDate || group.dueDate;
      }

      if (name !== undefined && String(name).trim()) {
        group.name = String(name).trim();
        await syncMasterFeeGroupName(school, group.name);
      }

      if (status === "Active" || status === "Inactive") {
        group.status = status;
      }

      await group.save();

      res.json({
        success: true,
        message: `Fee group "${group.name}" (${group.feeTerm}) updated`,
        data: group.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to update fee group");
    }
  },

  // DELETE /api/student-fee/fee-groups/:id
  deleteFeeGroup: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee group ID" });
      }
      const deleted = await StudentFeeGroup.findOneAndDelete({ _id: id, school });
      if (!deleted) return res.status(404).json({ success: false, message: "Fee group not found" });
      res.json({ success: true, message: `Fee group "${deleted.name}" (${deleted.feeTerm}) removed`, data: String(deleted._id) });
    } catch (error) {
      handleError(res, error, "Unable to remove fee group");
    }
  },

  // PATCH /api/student-fee/fee-groups/:id/status
  toggleFeeGroupStatus: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee group ID" });
      }
      const group = await StudentFeeGroup.findOne({ _id: id, school });
      if (!group) return res.status(404).json({ success: false, message: "Fee group not found" });

      const requested = req.body?.status;
      group.status =
        requested === "Active" || requested === "Inactive"
          ? requested
          : group.status === "Inactive"
            ? "Active"
            : "Inactive";
      await group.save();

      res.json({
        success: true,
        message: `${group.name} (${group.feeTerm}) marked as ${group.status}`,
        data: group.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to update fee group status");
    }
  },

  // POST /api/student-fee/fee-groups/:id/assign  &  /reassign
  assignFeeGroup: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      const isReassign = Boolean(req.body?.reassign || req.path.endsWith("/reassign"));

      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee group ID" });
      }
      const group = await StudentFeeGroup.findOne({ _id: id, school });
      if (!group) return res.status(404).json({ success: false, message: "Fee group not found" });
      if (group.status === "Inactive") {
        return res.status(400).json({ success: false, message: "Activate this fee group before assigning to students" });
      }

      const [students, activeRebates] = await Promise.all([
        StudentAdmission.find({ school, class: group.classId, isDisabled: { $ne: true } })
          .select("_id firstName lastName category gender")
          .lean(),
        FeeRebateRule.find({ school, status: "Active" }).lean(),
      ]);

      if (!students.length) {
        return res.status(400).json({
          success: false,
          message: `No active students found in ${group.className}`,
        });
      }

      const tag = groupTag(group._id);
      const existingDues = await FeeCollection.find({
        school,
        student: { $in: students.map((s) => s._id) },
        note: new RegExp(escapeRegex(tag)),
      });
      const existingByStudent = new Map(existingDues.map((d) => [String(d.student), d]));

      let newlyAssigned = 0;
      let refreshedCount = 0;
      let skippedCount = 0;
      let rebatesApplied = 0;

      for (const student of students) {
        const sid = String(student._id);
        const discount = computeRebateForStudent(student, group.items, activeRebates);
        if (discount > 0) rebatesApplied += 1;
        const netBalance = Math.max(0, Number((group.totalAmount - discount).toFixed(2)));
        const existingDue = existingByStudent.get(sid);

        if (existingDue) {
          if (isReassign && existingDue.status === "Pending" && (existingDue.paidAmount || 0) <= 0) {
            existingDue.feeGroup = group.name;
            existingDue.feeCode = `${group.feeTerm} (${group.items.map((i) => i.feeType).join(", ")})`;
            existingDue.amount = group.totalAmount;
            existingDue.discountAmount = discount;
            existingDue.balance = Math.max(0, Number((group.totalAmount - discount + (existingDue.fineAmount || 0)).toFixed(2)));
            existingDue.dueDate = group.dueDate || existingDue.dueDate;
            await existingDue.save();
            refreshedCount += 1;
          } else {
            skippedCount += 1;
          }
          continue;
        }

        await FeeCollection.create({
          school,
          student: student._id,
          feeGroup: group.name,
          feeCode: `${group.feeTerm} (${group.items.map((i) => i.feeType).join(", ")})`,
          dueDate: group.dueDate || new Date(),
          amount: group.totalAmount,
          paidAmount: 0,
          discountAmount: discount,
          fineAmount: 0,
          balance: netBalance,
          status: netBalance <= 0 ? "Paid" : "Pending",
          note: `${tag} Session: ${group.session} | Class: ${group.className} | Term: ${group.feeTerm}`,
          collectedBy: req.user?.id || school,
        });
        newlyAssigned += 1;
      }

      const assignedSet = new Set([
        ...(group.assignedStudentIds || []).map(String),
        ...students.map((s) => String(s._id)),
      ]);
      group.assignedStudentIds = [...assignedSet];
      group.assignedCount = assignedSet.size;
      group.lastAssignedAt = new Date();
      await group.save();

      const actionLabel = isReassign ? "Re-assigned" : "Assigned";
      res.json({
        success: true,
        message: `${actionLabel} ${group.name} (${group.feeTerm}) — ${newlyAssigned} new, ${refreshedCount} refreshed, ${skippedCount} already assigned${rebatesApplied ? ` (${rebatesApplied} rebate(s) applied)` : ""}`,
        data: { group: group.toObject(), newlyAssigned, refreshedCount, skippedCount, rebatesApplied },
      });
    } catch (error) {
      handleError(res, error, "Unable to assign fee group to students");
    }
  },

  // POST /api/student-fee/fee-groups/:id/purge-assign
  purgeFeeGroupAssign: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee group ID" });
      }
      const group = await StudentFeeGroup.findOne({ _id: id, school });
      if (!group) return res.status(404).json({ success: false, message: "Fee group not found" });

      const tagRegex = new RegExp(escapeRegex(groupTag(group._id)));
      const del = await FeeCollection.deleteMany({
        school,
        status: "Pending",
        paidAmount: { $lte: 0 },
        note: tagRegex,
      });

      const remaining = await FeeCollection.find({ school, note: tagRegex }).select("student").lean();
      const remainingIds = [...new Set(remaining.map((r) => String(r.student)))];
      group.assignedStudentIds = remainingIds;
      group.assignedCount = remainingIds.length;
      await group.save();

      res.json({
        success: true,
        message: del.deletedCount
          ? `Purged ${del.deletedCount} unpaid assigned due(s) for ${group.name} (${group.feeTerm})`
          : `No unpaid assigned dues found to purge for ${group.name} (${group.feeTerm})`,
        data: { group: group.toObject(), purgedCount: del.deletedCount || 0 },
      });
    } catch (error) {
      handleError(res, error, "Unable to purge assigned dues");
    }
  },

  // POST /api/student-fee/fee-groups/:id/purge-transport-fee
  purgeFeeGroupTransport: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee group ID" });
      }
      const group = await StudentFeeGroup.findOne({ _id: id, school });
      if (!group) return res.status(404).json({ success: false, message: "Fee group not found" });

      const transportRegex = /transport|bus|conveyance/i;
      const beforeItems = group.items || [];
      const removedItems = beforeItems.filter((i) => transportRegex.test(i.feeType));
      const keptItems = beforeItems.filter((i) => !transportRegex.test(i.feeType));
      const removedAmount = Number(removedItems.reduce((s, i) => s + (Number(i.amount) || 0), 0).toFixed(2));

      if (removedItems.length) {
        group.items = keptItems;
        group.totalAmount = Number(keptItems.reduce((s, i) => s + (Number(i.amount) || 0), 0).toFixed(2));
      }

      // Adjust unpaid pending dues for this group if transport was part of it
      const tagRegex = new RegExp(escapeRegex(groupTag(group._id)));
      let adjustedDues = 0;
      if (removedAmount > 0) {
        const pendingDues = await FeeCollection.find({
          school,
          status: "Pending",
          paidAmount: { $lte: 0 },
          note: tagRegex,
        });
        for (const due of pendingDues) {
          due.amount = group.totalAmount;
          due.feeCode = `${group.feeTerm} (${group.items.map((i) => i.feeType).join(", ") || "No Items"})`;
          due.balance = Math.max(0, Number((due.amount - (due.discountAmount || 0) + (due.fineAmount || 0)).toFixed(2)));
          await due.save();
          adjustedDues += 1;
        }
      }

      // Also purge standalone unpaid transport dues matching this class & term
      const studentsInClass = await StudentAdmission.find({ school, class: group.classId }).select("_id").lean();
      const termRegex = new RegExp(`\\b${escapeRegex(group.feeTerm)}\\b`, "i");
      const delStandalone = await FeeCollection.deleteMany({
        school,
        student: { $in: studentsInClass.map((s) => s._id) },
        status: "Pending",
        paidAmount: { $lte: 0 },
        $and: [
          { $or: [{ feeGroup: transportRegex }, { feeCode: transportRegex }] },
          { $or: [{ feeCode: termRegex }, { note: termRegex }] },
        ],
      });

      const totalPurged = removedItems.length + adjustedDues + (delStandalone.deletedCount || 0);
      group.transportFeePurgedAt = new Date();
      group.transportFeePurgedCount = (group.transportFeePurgedCount || 0) + totalPurged;
      await group.save();

      res.json({
        success: true,
        message: totalPurged
          ? `Purged transport fee for ${group.name} (${group.feeTerm}) — ${removedItems.length} head(s), ${adjustedDues + (delStandalone.deletedCount || 0)} pending due(s) updated`
          : `No transport fee found in ${group.name} (${group.feeTerm})`,
        data: { group: group.toObject(), totalPurged },
      });
    } catch (error) {
      handleError(res, error, "Unable to purge transport fee");
    }
  },

  // POST /api/student-fee/fee-groups/:id/assign-late-fee
  assignFeeGroupLateFee: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee group ID" });
      }
      const group = await StudentFeeGroup.findOne({ _id: id, school });
      if (!group) return res.status(404).json({ success: false, message: "Fee group not found" });

      const { type = "Fixed", amount, graceDays = 0, maxCap = 0, applyToUnpaid = true, remarks = "" } = req.body || {};
      const cleanType = ["Fixed", "PerDay", "Percentage"].includes(type) ? type : "Fixed";
      const numericAmount = Number(amount);
      const numericGrace = Math.max(0, parseInt(graceDays, 10) || 0);
      const numericCap = Math.max(0, Number(maxCap) || 0);

      if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
        return res.status(400).json({ success: false, message: "Late fee amount must be greater than 0" });
      }

      let affectedDues = 0;
      if (applyToUnpaid) {
        const tagRegex = new RegExp(escapeRegex(groupTag(group._id)));
        const pendingDues = await FeeCollection.find({
          school,
          status: { $in: ["Pending", "Partial"] },
          note: tagRegex,
        });
        const now = new Date();
        for (const due of pendingDues) {
          let fine = 0;
          if (cleanType === "Fixed") fine = numericAmount;
          else if (cleanType === "Percentage") fine = ((Number(due.amount) || 0) * numericAmount) / 100;
          else if (cleanType === "PerDay") {
            const ref = group.dueDate || due.dueDate;
            if (ref) {
              const eff = new Date(ref.getTime() + numericGrace * 86400000);
              const days = Math.max(0, Math.floor((now.getTime() - eff.getTime()) / 86400000));
              fine = days * numericAmount;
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

      group.lateFee = {
        enabled: true,
        type: cleanType,
        amount: Number(numericAmount.toFixed(2)),
        graceDays: numericGrace,
        maxCap: Number(numericCap.toFixed(2)),
        remarks: String(remarks || "").trim(),
        assignedAt: new Date(),
        assignedCount: affectedDues,
      };
      await group.save();

      const labelStr =
        cleanType === "Percentage"
          ? `${numericAmount}%`
          : cleanType === "PerDay"
            ? `₹${numericAmount}/day`
            : `₹${numericAmount} fixed`;

      res.json({
        success: true,
        message: affectedDues
          ? `Late fee (${labelStr}) assigned to ${group.name} (${group.feeTerm}) — ${affectedDues} due(s) updated`
          : `Late fee (${labelStr}) assigned to ${group.name} (${group.feeTerm})`,
        data: { group: group.toObject(), affectedDues },
      });
    } catch (error) {
      handleError(res, error, "Unable to assign late fee to fee group");
    }
  },

  // POST /api/student-fee/fee-groups/:id/remove-late-fee
  removeFeeGroupLateFee: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid fee group ID" });
      }
      const group = await StudentFeeGroup.findOne({ _id: id, school });
      if (!group) return res.status(404).json({ success: false, message: "Fee group not found" });

      const tagRegex = new RegExp(escapeRegex(groupTag(group._id)));
      const duesWithFine = await FeeCollection.find({
        school,
        status: { $in: ["Pending", "Partial"] },
        fineAmount: { $gt: 0 },
        note: tagRegex,
      });

      let cleared = 0;
      for (const due of duesWithFine) {
        due.fineAmount = 0;
        due.balance = Math.max(
          0,
          Number(((Number(due.amount) || 0) - (Number(due.paidAmount) || 0) - (Number(due.discountAmount) || 0)).toFixed(2))
        );
        await due.save();
        cleared += 1;
      }

      group.lateFee = {
        enabled: false,
        type: "Fixed",
        amount: 0,
        graceDays: 0,
        maxCap: 0,
        remarks: "",
        assignedAt: null,
        assignedCount: 0,
      };
      await group.save();

      res.json({
        success: true,
        message: cleared
          ? `Late fee removed from ${group.name} (${group.feeTerm}) — ${cleared} due(s) updated`
          : `Late fee removed from ${group.name} (${group.feeTerm})`,
        data: { group: group.toObject(), cleared },
      });
    } catch (error) {
      handleError(res, error, "Unable to remove late fee from fee group");
    }
  },

  // ─── Multi Group Assign: Search Students + Class Fee Groups ────────────────
  // GET /api/student-fee/multi-group-assign/search?session=...&classId=...&sections=A,B
  searchMultiGroupAssign: async (req, res) => {
    try {
      const school = schoolId(req);
      const session = String(req.query.session || "").trim();
      const classId = String(req.query.classId || "").trim();
      const sectionsParam = String(req.query.sections || "").trim();

      if (!classId || !mongoose.Types.ObjectId.isValid(classId)) {
        return res.json({
          success: true,
          data: {
            session,
            classId: "",
            students: [],
            groups: [],
            summary: { totalStudents: 0, totalGroups: 0, withTransport: 0, withHostel: 0 },
          },
        });
      }

      const sectionTokens = new Set(
        sectionsParam
          ? sectionsParam
              .split(",")
              .map((s) => normalizeSectionToken(s))
              .filter(Boolean)
          : []
      );

      const classObjId = new mongoose.Types.ObjectId(classId);

      const admissionFilter = {
        school,
        $or: [{ class: classObjId }, { additionalClasses: classObjId }],
        isDisabled: { $ne: true },
        status: { $ne: "Inactive" },
      };

      const groupFilter = { school, classId: classObjId, status: "Active" };
      if (session) groupFilter.session = session;

      const [
        classDoc,
        admissionsAll,
        legacyStudentsAll,
        groups,
        transportRoutes,
        transportResources,
        hostelResources,
        existingAssignments,
      ] = await Promise.all([
        Class.findOne({ _id: classObjId, school }).select("_id class_text class_num").lean(),
        StudentAdmission.find(admissionFilter)
          .select(
            "_id firstName lastName admissionNo rollNumber class section category gender transportEnabled route pickupPoint hostelEnabled hostel roomNumber feesDetails studentUser"
          )
          .sort({ admissionNo: 1, firstName: 1 })
          .lean(),
        Student.find({ school, student_class: classObjId })
          .select("_id name email roll_number gender student_class")
          .sort({ roll_number: 1, name: 1 })
          .lean(),
        StudentFeeGroup.find(groupFilter).sort({ termOrder: 1, name: 1, createdAt: 1 }).lean(),
        TransportRoute.find({ school }).select("_id fare route_name").lean(),
        TransportResource.find({ school, resource: { $in: ["assign-student", "stoppage", "routes"] } }).lean(),
        HostelResource.find({ school, resource: { $in: ["assign-fee", "rooms"] } }).lean(),
        session
          ? FeeGroupAssignment.find({ school, session }).lean()
          : FeeGroupAssignment.find({ school }).lean(),
      ]);

      // Merge StudentAdmission + Student-only accounts (deduplicating via studentUser link)
      const linkedUserIds = new Set(
        admissionsAll.map((a) => (a.studentUser ? String(a.studentUser) : "")).filter(Boolean)
      );
      const standaloneLegacy = legacyStudentsAll
        .filter((st) => !linkedUserIds.has(String(st._id)))
        .map((st) => {
          const emailPrefix = String(st.email || "").split("@")[0] || "";
          return {
            _id: st._id,
            firstName: st.name || "",
            lastName: "",
            admissionNo: st.roll_number || emailPrefix || "",
            rollNumber: st.roll_number || "",
            section: "",
            category: "",
            gender: st.gender || "",
            transportEnabled: false,
            hostelEnabled: false,
            feesDetails: [],
            isLegacyStudent: true,
          };
        });

      const allClassStudents = [...admissionsAll, ...standaloneLegacy];
      const classTotalStudents = allClassStudents.length;

      // Collect actual sections present among students in this class
      const availableSectionsSet = new Set();
      allClassStudents.forEach((s) => {
        const sec = String(s.section || "").trim();
        if (sec) availableSectionsSet.add(sec);
      });
      const availableSections = [...availableSectionsSet].sort((a, b) => a.localeCompare(b));

      // Forgiving case-insensitive + prefix-tolerant section filtering ("Section A" matches "A" and vice versa)
      const students = sectionTokens.size
        ? allClassStudents.filter((s) => sectionTokens.has(normalizeSectionToken(s.section)))
        : allClassStudents;

      const classLabel = classDoc?.class_text || (classDoc ? `Class ${classDoc.class_num}` : "");

      // Build Transport Fee lookup maps
      const routeFareById = new Map(transportRoutes.map((r) => [String(r._id), Number(r.fare) || 0]));
      const stoppageFareByName = new Map();
      const assignedTransportByStudent = new Map();

      transportResources.forEach((tr) => {
        const d = tr.data || {};
        if (tr.resource === "stoppage") {
          const stopName = String(d.stoppageName || d.name || d.stopName || "").trim().toLowerCase();
          const fee = Number(d.fare ?? d.fee ?? d.amount ?? d.monthlyFee ?? 0) || 0;
          if (stopName && fee > 0) stoppageFareByName.set(stopName, fee);
        } else if (tr.resource === "assign-student") {
          const sid = String(d.studentId || d.student || "").trim();
          const adm = String(d.admissionNo || "").trim().toLowerCase();
          const fee = Number(d.fare ?? d.fee ?? d.amount ?? d.transportFee ?? d.monthlyFee ?? 0) || 0;
          if (sid) assignedTransportByStudent.set(sid, fee);
          if (adm && fee > 0) assignedTransportByStudent.set(`adm:${adm}`, fee);
        }
      });

      // Build Hostel Fee lookup maps
      const roomFeeByNumber = new Map();
      const assignedHostelByStudent = new Map();

      hostelResources.forEach((hr) => {
        const d = hr.data || {};
        if (hr.resource === "rooms") {
          const rNo = String(d.roomNumber || d.roomNo || d.name || "").trim().toLowerCase();
          const fee = Number(d.costPerBed ?? d.fee ?? d.amount ?? d.monthlyFee ?? 0) || 0;
          if (rNo && fee > 0) roomFeeByNumber.set(rNo, fee);
        } else if (hr.resource === "assign-fee") {
          const sid = String(d.studentId || d.student || "").trim();
          const adm = String(d.admissionNo || "").trim().toLowerCase();
          const fee = Number(d.fee ?? d.amount ?? d.hostelFee ?? d.monthlyFee ?? d.totalAmount ?? 0) || 0;
          if (sid) assignedHostelByStudent.set(sid, fee);
          if (adm && fee > 0) assignedHostelByStudent.set(`adm:${adm}`, fee);
        }
      });

      // Map existing assignments by studentId
      const assignmentByStudent = new Map();
      existingAssignments.forEach((a) => {
        if (a.studentId) assignmentByStudent.set(String(a.studentId), a);
      });

      const resolveFeeFromItems = (student, regex) => {
        let sum = 0;
        (student.feesDetails || []).forEach((fd) => {
          (fd.feeItems || []).forEach((fi) => {
            if (regex.test(String(fi.feesType || ""))) {
              sum += Number(fi.amount) || 0;
            }
          });
        });
        return sum;
      };

      let withTransport = 0;
      let withHostel = 0;

      const studentRows = students.map((s) => {
        const sid = String(s._id);
        const admKey = `adm:${String(s.admissionNo || "").trim().toLowerCase()}`;

        let transportFee =
          assignedTransportByStudent.get(sid) ??
          assignedTransportByStudent.get(admKey) ??
          0;
        if (!transportFee && s.transportEnabled) {
          const stopKey = String(s.pickupPoint || "").trim().toLowerCase();
          transportFee =
            (stopKey && stoppageFareByName.get(stopKey)) ||
            (s.route && routeFareById.get(String(s.route))) ||
            resolveFeeFromItems(s, /transport|bus|conveyance/i) ||
            0;
        } else if (!transportFee) {
          transportFee = resolveFeeFromItems(s, /transport|bus|conveyance/i) || 0;
        }

        let hostelFee =
          assignedHostelByStudent.get(sid) ??
          assignedHostelByStudent.get(admKey) ??
          0;
        if (!hostelFee && s.hostelEnabled) {
          const roomKey = String(s.roomNumber || "").trim().toLowerCase();
          hostelFee =
            (roomKey && roomFeeByNumber.get(roomKey)) ||
            resolveFeeFromItems(s, /hostel|boarding/i) ||
            0;
        } else if (!hostelFee) {
          hostelFee = resolveFeeFromItems(s, /hostel|boarding/i) || 0;
        }

        transportFee = Number(transportFee) || 0;
        hostelFee = Number(hostelFee) || 0;
        if (transportFee > 0) withTransport += 1;
        if (hostelFee > 0) withHostel += 1;

        const existingAsg = assignmentByStudent.get(sid);
        const fullName = `${s.firstName || ""} ${s.lastName || ""}`.trim().toUpperCase();

        return {
          _id: sid,
          studentName: fullName,
          admissionNo: s.admissionNo || "",
          displayName: s.admissionNo ? `${fullName} (${s.admissionNo})` : fullName,
          rollNumber: s.rollNumber || "",
          className: classLabel,
          section: s.section || "",
          category: s.category || "",
          gender: s.gender || "",
          transportFee,
          hostelFee,
          assignedGroups: (existingAsg?.groups || []).map((g) => ({
            groupId: g.groupId ? String(g.groupId) : null,
            name: g.name,
            feeTerm: g.feeTerm || "",
            amount: g.amount || 0,
          })),
          assignedTotal: existingAsg?.totalAmount || 0,
        };
      });

      const groupOptions = groups.map((g) => ({
        _id: String(g._id),
        name: g.name,
        feeTerm: g.feeTerm,
        label: `${g.name} - ${g.feeTerm}`,
        totalAmount: Number(g.totalAmount) || 0,
        items: g.items || [],
        dueDate: g.dueDate || null,
        assignedCount: g.assignedCount || 0,
      }));

      res.json({
        success: true,
        data: {
          session,
          classId,
          className: classLabel,
          classTotalStudents,
          availableSections,
          students: studentRows,
          groups: groupOptions,
          summary: {
            totalStudents: studentRows.length,
            totalGroups: groupOptions.length,
            withTransport,
            withHostel,
          },
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to search students and fee groups");
    }
  },

  // ─── Multi Group Assign: Bulk Assign Selected Groups to Selected Students ──
  // POST /api/student-fee/multi-group-assign/assign
  bulkAssignMultiGroups: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        session,
        classId,
        studentIds = [],
        groupIds = [],
        includeTransportHostel = true,
      } = req.body || {};

      const cleanSession = String(session || "").trim();
      if (!cleanSession) {
        return res.status(400).json({ success: false, message: "Academic session is required" });
      }

      const validStudentIds = Array.isArray(studentIds)
        ? [...new Set(studentIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).map(String))]
        : [];
      const validGroupIds = Array.isArray(groupIds)
        ? [...new Set(groupIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).map(String))]
        : [];

      if (!validStudentIds.length) {
        return res.status(400).json({ success: false, message: "Please select at least one student" });
      }
      if (!validGroupIds.length) {
        return res.status(400).json({ success: false, message: "Please select at least one fee group" });
      }

      const [admissionStudents, legacyStudents, groups, activeRebates, classDoc, transportRoutes, transportResources, hostelResources] =
        await Promise.all([
          StudentAdmission.find({ _id: { $in: validStudentIds }, school })
            .select(
              "_id firstName lastName admissionNo class section category gender transportEnabled route pickupPoint hostelEnabled hostel roomNumber feesDetails"
            )
            .lean(),
          Student.find({ _id: { $in: validStudentIds }, school })
            .select("_id name email roll_number gender student_class")
            .lean(),
          StudentFeeGroup.find({ _id: { $in: validGroupIds }, school, status: "Active" }),
          FeeRebateRule.find({ school, status: "Active" }).lean(),
          classId && mongoose.Types.ObjectId.isValid(classId)
            ? Class.findOne({ _id: classId, school }).select("_id class_text class_num").lean()
            : Promise.resolve(null),
          TransportRoute.find({ school }).select("_id fare").lean(),
          TransportResource.find({ school, resource: { $in: ["assign-student", "stoppage"] } }).lean(),
          HostelResource.find({ school, resource: { $in: ["assign-fee", "rooms"] } }).lean(),
        ]);

      const foundAdmissionIds = new Set(admissionStudents.map((s) => String(s._id)));
      const students = [
        ...admissionStudents,
        ...legacyStudents
          .filter((ls) => !foundAdmissionIds.has(String(ls._id)))
          .map((ls) => ({
            _id: ls._id,
            firstName: ls.name || "",
            lastName: "",
            admissionNo: ls.roll_number || String(ls.email || "").split("@")[0] || "",
            section: "",
            category: "",
            gender: ls.gender || "",
            transportEnabled: false,
            hostelEnabled: false,
          })),
      ];

      if (!students.length) {
        return res.status(404).json({ success: false, message: "No valid students found" });
      }
      if (!groups.length) {
        return res.status(404).json({ success: false, message: "No active fee groups found" });
      }

      const routeFareById = new Map(transportRoutes.map((r) => [String(r._id), Number(r.fare) || 0]));
      const stoppageFareByName = new Map();
      const assignedTransportByStudent = new Map();
      transportResources.forEach((tr) => {
        const d = tr.data || {};
        if (tr.resource === "stoppage") {
          const k = String(d.stoppageName || d.name || d.stopName || "").trim().toLowerCase();
          const fee = Number(d.fare ?? d.fee ?? d.amount ?? d.monthlyFee ?? 0) || 0;
          if (k && fee > 0) stoppageFareByName.set(k, fee);
        } else if (tr.resource === "assign-student") {
          const sid = String(d.studentId || d.student || "").trim();
          const fee = Number(d.fare ?? d.fee ?? d.amount ?? d.transportFee ?? d.monthlyFee ?? 0) || 0;
          if (sid) assignedTransportByStudent.set(sid, fee);
        }
      });

      const roomFeeByNumber = new Map();
      const assignedHostelByStudent = new Map();
      hostelResources.forEach((hr) => {
        const d = hr.data || {};
        if (hr.resource === "rooms") {
          const k = String(d.roomNumber || d.roomNo || d.name || "").trim().toLowerCase();
          const fee = Number(d.costPerBed ?? d.fee ?? d.amount ?? d.monthlyFee ?? 0) || 0;
          if (k && fee > 0) roomFeeByNumber.set(k, fee);
        } else if (hr.resource === "assign-fee") {
          const sid = String(d.studentId || d.student || "").trim();
          const fee = Number(d.fee ?? d.amount ?? d.hostelFee ?? d.monthlyFee ?? d.totalAmount ?? 0) || 0;
          if (sid) assignedHostelByStudent.set(sid, fee);
        }
      });

      let assignedDues = 0;
      let skippedDuplicates = 0;
      let rebatesApplied = 0;

      // Track newly assigned students per group
      const groupStudentSets = new Map(
        groups.map((g) => [String(g._id), new Set((g.assignedStudentIds || []).map(String))])
      );

      for (const student of students) {
        const sid = String(student._id);
        const fullName = `${student.firstName || ""} ${student.lastName || ""}`.trim();
        const studentClassName = classDoc?.class_text || groups[0]?.className || "";

        let studentTransport = assignedTransportByStudent.get(sid) || 0;
        if (!studentTransport && student.transportEnabled) {
          const stopKey = String(student.pickupPoint || "").trim().toLowerCase();
          studentTransport =
            (stopKey && stoppageFareByName.get(stopKey)) ||
            (student.route && routeFareById.get(String(student.route))) ||
            0;
        }

        let studentHostel = assignedHostelByStudent.get(sid) || 0;
        if (!studentHostel && student.hostelEnabled) {
          const roomKey = String(student.roomNumber || "").trim().toLowerCase();
          studentHostel = (roomKey && roomFeeByNumber.get(roomKey)) || 0;
        }

        // Load or prepare canonical FeeGroupAssignment document for this student + session
        let assignmentDoc = await FeeGroupAssignment.findOne({
          school,
          studentId: student._id,
          session: cleanSession,
        });
        const existingGroupEntries = assignmentDoc ? [...(assignmentDoc.groups || [])] : [];
        const existingKeys = new Set(
          existingGroupEntries.map((ge) => (ge.groupId ? String(ge.groupId) : String(ge.name || "").toUpperCase()))
        );

        for (const group of groups) {
          const gid = String(group._id);
          const tag = groupTag(gid);
          const groupDisplayLabel = `${group.name} - ${group.feeTerm}`;

          const alreadyDue = await FeeCollection.findOne({
            school,
            student: student._id,
            note: new RegExp(escapeRegex(tag)),
          })
            .select("_id")
            .lean();

          // Calculate extra Transport/Hostel if enabled and not already part of group items
          const hasTransportInGroup = (group.items || []).some((i) => /transport|bus/i.test(i.feeType));
          const hasHostelInGroup = (group.items || []).some((i) => /hostel|boarding/i.test(i.feeType));
          const effectiveItems = [...(group.items || [])];
          if (includeTransportHostel && studentTransport > 0 && !hasTransportInGroup) {
            effectiveItems.push({ feeType: "Transport", amount: studentTransport });
          }
          if (includeTransportHostel && studentHostel > 0 && !hasHostelInGroup) {
            effectiveItems.push({ feeType: "Hostel", amount: studentHostel });
          }

          const grossAmount = Number(effectiveItems.reduce((s, i) => s + (Number(i.amount) || 0), 0).toFixed(2));
          const discount = computeRebateForStudent(student, effectiveItems, activeRebates);
          const netBalance = Math.max(0, Number((grossAmount - discount).toFixed(2)));

          if (alreadyDue) {
            skippedDuplicates += 1;
          } else {
            if (discount > 0) rebatesApplied += 1;
            await FeeCollection.create({
              school,
              student: student._id,
              feeGroup: group.name,
              feeCode: `${group.feeTerm} (${effectiveItems.map((i) => i.feeType).join(", ")})`,
              dueDate: group.dueDate || new Date(),
              amount: grossAmount,
              paidAmount: 0,
              discountAmount: discount,
              fineAmount: 0,
              balance: netBalance,
              status: netBalance <= 0 ? "Paid" : "Pending",
              note: `${tag} Session: ${cleanSession} | Class: ${studentClassName} | Term: ${group.feeTerm}`,
              collectedBy: req.user?.id || school,
            });
            assignedDues += 1;
          }

          groupStudentSets.get(gid)?.add(sid);

          if (!existingKeys.has(gid) && !existingKeys.has(groupDisplayLabel.toUpperCase())) {
            existingKeys.add(gid);
            existingGroupEntries.push({
              groupId: group._id,
              name: groupDisplayLabel,
              feeTerm: group.feeTerm,
              amount: netBalance,
            });
          }
        }

        const totalAssigned = Number(
          existingGroupEntries.reduce((sum, item) => sum + (Number(item.amount) || 0), 0).toFixed(2)
        );

        if (assignmentDoc) {
          assignmentDoc.groups = existingGroupEntries;
          assignmentDoc.totalAmount = totalAssigned;
          assignmentDoc.status = "Active";
          await assignmentDoc.save();
        } else {
          await FeeGroupAssignment.create({
            school,
            studentId: student._id,
            studentName: fullName,
            admissionNo: student.admissionNo || "",
            className: studentClassName,
            section: student.section || "",
            session: cleanSession,
            groups: existingGroupEntries,
            totalAmount: totalAssigned,
            status: "Active",
            createdBy: req.user?.id || null,
          });
        }
      }

      // Persist updated assignment counts on each StudentFeeGroup
      for (const group of groups) {
        const set = groupStudentSets.get(String(group._id));
        if (set) {
          group.assignedStudentIds = [...set];
          group.assignedCount = set.size;
          group.lastAssignedAt = new Date();
          await group.save();
        }
      }

      res.json({
        success: true,
        message: assignedDues
          ? `Assigned ${assignedDues} fee group due(s) across ${students.length} student(s)${skippedDuplicates ? ` (${skippedDuplicates} already assigned)` : ""}${rebatesApplied ? ` · ${rebatesApplied} rebate(s) applied` : ""}`
          : `All selected fee groups were already assigned to the selected ${students.length} student(s)`,
        data: {
          assignedDues,
          skippedDuplicates,
          studentsUpdated: students.length,
          groupsSelected: groups.length,
          rebatesApplied,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to assign selected fee groups");
    }
  },

  // ─── Student Dues List (Back Dues): Search Students + Back Dues ────────────
  // GET /api/student-fee/back-dues/search
  searchStudentDuesList: async (req, res) => {
    try {
      const school = schoolId(req);
      const session = String(req.query.session || "").trim();
      const username = String(req.query.username || "").trim();
      const classId = String(req.query.classId || "").trim();
      const section = String(req.query.section || "").trim();
      const rollNo = String(req.query.rollNo || "").trim();
      const studyStatus = String(req.query.studyStatus || "CURRENTLY STUDYING").trim().toUpperCase();
      const admissionNo = String(req.query.admissionNo || "").trim();
      const search = String(req.query.search || "").trim();

      const hasClassId = Boolean(classId && mongoose.Types.ObjectId.isValid(classId));
      const classObjId = hasClassId ? new mongoose.Types.ObjectId(classId) : null;

      // Also check Dropout / Passout activity records for accurate status filtering
      const [activityRecords, classes] = await Promise.all([
        studyStatus === "DROPOUT" || studyStatus === "PASSOUT"
          ? StudentInfoActivity.find({
              school,
              resource: { $in: ["dropout", "passout", "dropout-passout"] },
            })
              .select("student resource data")
              .lean()
          : Promise.resolve([]),
        Class.find({ school }).select("_id class_text class_num").lean(),
      ]);

      const classMap = new Map(
        classes.map((c) => [String(c._id), c.class_text || `Class ${c.class_num}`])
      );

      const dropoutIds = new Set();
      const passoutIds = new Set();
      activityRecords.forEach((act) => {
        if (!act.student) return;
        const sid = String(act.student);
        const typeStr = String(act.data?.type || act.data?.status || act.resource || "").toLowerCase();
        if (typeStr.includes("dropout")) dropoutIds.add(sid);
        if (typeStr.includes("passout")) passoutIds.add(sid);
      });

      // Build StudentAdmission query
      const admissionFilter = { school };
      if (classObjId) {
        admissionFilter.$or = [{ class: classObjId }, { additionalClasses: classObjId }];
      }
      if (studyStatus === "CURRENTLY STUDYING") {
        admissionFilter.isDisabled = { $ne: true };
        admissionFilter.status = { $ne: "Inactive" };
      } else if (studyStatus === "DROPOUT") {
        const dropOr = [{ isDisabled: true }];
        if (dropoutIds.size) {
          dropOr.push({ _id: { $in: [...dropoutIds] } });
        }
        admissionFilter.$and = [...(admissionFilter.$and || []), { $or: dropOr }];
      } else if (studyStatus === "PASSOUT") {
        const passOr = [{ status: "Inactive", isDisabled: { $ne: true } }];
        if (passoutIds.size) {
          passOr.push({ _id: { $in: [...passoutIds] } });
        }
        admissionFilter.$and = [...(admissionFilter.$and || []), { $or: passOr }];
      }

      const [schoolDoc, admissionsRaw, legacyRaw, backDuesRaw] = await Promise.all([
        School.findById(school).select("shortName school_name").lean(),
        StudentAdmission.find(admissionFilter)
          .populate("class", "class_text class_num")
          .populate("studentUser", "email name")
          .select(
            "_id username firstName lastName admissionNo rollNumber class section fatherName guardianName mobileNumber alternateMobileNumber status isDisabled studentUser"
          )
          .sort({ rollNumber: 1, admissionNo: 1, firstName: 1 })
          .limit(2000)
          .lean(),
        studyStatus === "CURRENTLY STUDYING" || studyStatus === "ALL" || !studyStatus
          ? Student.find(classObjId ? { school, student_class: classObjId } : { school })
              .select("_id name email roll_number guardian guardian_phone student_class")
              .limit(2000)
              .lean()
          : Promise.resolve([]),
        FeeBackDue.find(session ? { school, session } : { school })
          .sort({ updatedAt: -1 })
          .lean(),
      ]);

      const schoolPrefix = buildSchoolPrefix(schoolDoc);

      // Merge StudentAdmission + Student-only accounts
      const linkedUsers = new Set(
        admissionsRaw.map((a) => (a.studentUser?._id || a.studentUser ? String(a.studentUser._id || a.studentUser) : "")).filter(Boolean)
      );

      const combined = [
        ...admissionsRaw.map((s) => {
          const emailPrefix = String(s.studentUser?.email || "").split("@")[0] || "";
          const derivedUsername = formatDisplayUsername(s.username || emailPrefix, s.admissionNo, schoolPrefix);
          return {
            _id: String(s._id),
            username: derivedUsername,
            classId: s.class?._id ? String(s.class._id) : s.class ? String(s.class) : "",
            className: s.class?.class_text || classMap.get(String(s.class?._id || s.class)) || "",
            section: String(s.section || "").trim(),
            rollNo: String(s.rollNumber || "").trim(),
            name: `${s.firstName || ""} ${s.lastName || ""}`.trim().toUpperCase(),
            fatherName: String(s.fatherName || s.guardianName || "").trim().toUpperCase(),
            contactNo: String(s.mobileNumber || s.alternateMobileNumber || "").trim(),
            admissionNo: String(s.admissionNo || "").trim(),
            studyStatus: s.isDisabled ? "DROPOUT" : s.status === "Inactive" ? "PASSOUT" : "CURRENTLY STUDYING",
          };
        }),
        ...legacyRaw
          .filter((ls) => !linkedUsers.has(String(ls._id)))
          .map((ls) => {
            const emailPrefix = String(ls.email || "").split("@")[0] || "";
            return {
              _id: String(ls._id),
              username: formatDisplayUsername(emailPrefix, ls.roll_number, schoolPrefix),
              classId: ls.student_class ? String(ls.student_class) : "",
              className: classMap.get(String(ls.student_class || "")) || "",
              section: "",
              rollNo: String(ls.roll_number || "").trim(),
              name: String(ls.name || "").trim().toUpperCase(),
              fatherName: String(ls.guardian || "").trim().toUpperCase(),
              contactNo: String(ls.guardian_phone || "").trim(),
              admissionNo: String(ls.roll_number || emailPrefix || "").trim(),
              studyStatus: "CURRENTLY STUDYING",
            };
          }),
      ];

      // Apply forgiving in-memory filters for section, username, rollNo, admissionNo, and global search
      const secToken = section ? normalizeSectionToken(section) : "";
      const userQ = username.toLowerCase();
      const rollQ = rollNo.toLowerCase();
      const admQ = admissionNo.toLowerCase();
      const freeQ = search.toLowerCase();

      const filteredStudents = combined.filter((st) => {
        if (secToken && normalizeSectionToken(st.section) !== secToken) return false;
        if (userQ && !st.username.toLowerCase().includes(userQ)) return false;
        if (rollQ && !st.rollNo.toLowerCase().includes(rollQ)) return false;
        if (admQ && !st.admissionNo.toLowerCase().includes(admQ)) return false;
        if (freeQ) {
          const hay = [st.username, st.name, st.fatherName, st.contactNo, st.admissionNo, st.rollNo, st.className]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(freeQ)) return false;
        }
        return true;
      });

      // Map latest FeeBackDue record per studentId (fallback to admissionNo)
      const dueByStudentId = new Map();
      const dueByAdmNo = new Map();
      backDuesRaw.forEach((bd) => {
        if (bd.studentId && !dueByStudentId.has(String(bd.studentId))) {
          dueByStudentId.set(String(bd.studentId), bd);
        }
        if (bd.admissionNo && !dueByAdmNo.has(String(bd.admissionNo).toLowerCase())) {
          dueByAdmNo.set(String(bd.admissionNo).toLowerCase(), bd);
        }
      });

      let studentsWithBackDues = 0;
      let totalBackDues = 0;
      let totalPaid = 0;
      let totalBalance = 0;

      const rows = filteredStudents.map((st) => {
        const due =
          dueByStudentId.get(st._id) ||
          (st.admissionNo ? dueByAdmNo.get(st.admissionNo.toLowerCase()) : null) ||
          null;
        const backDueAmount = Number(due?.amount) || 0;
        const paidAmount = Number(due?.paidAmount) || 0;
        const balance = due ? Math.max(0, Number(due.balance ?? backDueAmount - paidAmount) || 0) : 0;

        if (backDueAmount > 0) studentsWithBackDues += 1;
        totalBackDues += backDueAmount;
        totalPaid += paidAmount;
        totalBalance += balance;

        return {
          ...st,
          backDueId: due?._id ? String(due._id) : null,
          backDueAmount,
          paidAmount,
          balance,
          dueDate: due?.dueDate || null,
          reason: due?.reason || "",
          backDueStatus: due?.status || (backDueAmount > 0 ? "Pending" : "None"),
          backDueUpdatedAt: due?.updatedAt || null,
        };
      });

      res.json({
        success: true,
        data: {
          session,
          students: rows,
          summary: {
            totalStudents: rows.length,
            studentsWithBackDues,
            totalBackDues: Number(totalBackDues.toFixed(2)),
            totalPaid: Number(totalPaid.toFixed(2)),
            totalBalance: Number(totalBalance.toFixed(2)),
          },
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to search student dues list");
    }
  },

  // ─── Update Student Back Dues ──────────────────────────────────────────────
  // PUT /api/student-fee/back-dues/student/:studentId
  upsertStudentBackDue: async (req, res) => {
    try {
      const school = schoolId(req);
      const { studentId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(studentId)) {
        return res.status(400).json({ success: false, message: "Invalid student ID" });
      }

      const {
        session,
        amount,
        paidAmount = 0,
        dueDate = "",
        reason = "",
        status,
        syncFeeCollection = true,
      } = req.body || {};

      const cleanSession = String(session || "").trim();
      if (!cleanSession) {
        return res.status(400).json({ success: false, message: "Academic session is required" });
      }

      const numAmount = Number(amount);
      const numPaid = Number(paidAmount) || 0;
      if (!Number.isFinite(numAmount) || numAmount < 0) {
        return res.status(400).json({ success: false, message: "Back Dues Amount must be 0 or greater" });
      }
      if (!Number.isFinite(numPaid) || numPaid < 0) {
        return res.status(400).json({ success: false, message: "Paid Amount must be 0 or greater" });
      }

      // Resolve student from StudentAdmission or Student
      let studentDoc = await StudentAdmission.findOne({ _id: studentId, school })
        .populate("class", "class_text class_num")
        .lean();
      let studentName = "";
      let admissionNo = "";
      let className = "";

      if (studentDoc) {
        studentName = `${studentDoc.firstName || ""} ${studentDoc.lastName || ""}`.trim();
        admissionNo = studentDoc.admissionNo || "";
        className = studentDoc.class?.class_text || "";
      } else {
        const legacy = await Student.findOne({ _id: studentId, school })
          .populate("student_class", "class_text class_num")
          .lean();
        if (!legacy) {
          return res.status(404).json({ success: false, message: "Student not found" });
        }
        studentName = legacy.name || "";
        admissionNo = legacy.roll_number || String(legacy.email || "").split("@")[0] || "";
        className = legacy.student_class?.class_text || "";
      }

      const balance = Math.max(0, Number((numAmount - numPaid).toFixed(2)));
      let resolvedStatus = status;
      if (!["Pending", "Partial", "Recovered", "Cancelled"].includes(resolvedStatus)) {
        if (numAmount === 0 || balance === 0) resolvedStatus = "Recovered";
        else if (numPaid > 0) resolvedStatus = "Partial";
        else resolvedStatus = "Pending";
      }

      const parsedDueDate = parseOptionalDate(dueDate);

      let backDue = await FeeBackDue.findOne({ school, studentId, session: cleanSession });
      if (backDue) {
        backDue.studentName = studentName || backDue.studentName;
        backDue.admissionNo = admissionNo;
        backDue.className = className;
        backDue.amount = Number(numAmount.toFixed(2));
        backDue.paidAmount = Number(numPaid.toFixed(2));
        backDue.balance = balance;
        backDue.dueDate = parsedDueDate || backDue.dueDate;
        backDue.reason = String(reason || "").trim();
        backDue.status = resolvedStatus;
        await backDue.save();
      } else {
        backDue = await FeeBackDue.create({
          school,
          studentId,
          studentName,
          admissionNo,
          className,
          session: cleanSession,
          amount: Number(numAmount.toFixed(2)),
          paidAmount: Number(numPaid.toFixed(2)),
          balance,
          dueDate: parsedDueDate || undefined,
          reason: String(reason || "").trim(),
          status: resolvedStatus,
          createdBy: req.user?.id || null,
        });
      }

      // Sync with FeeCollection so Back Dues immediately appears in Fee Payment
      if (syncFeeCollection) {
        const tag = `[BACKDUE:${cleanSession}]`;
        const tagRegex = new RegExp(escapeRegex(tag));
        const existingCol = await FeeCollection.findOne({ school, student: studentId, note: tagRegex });

        if (numAmount <= 0 || resolvedStatus === "Cancelled") {
          if (existingCol && (existingCol.paidAmount || 0) <= 0) {
            await FeeCollection.deleteOne({ _id: existingCol._id });
          }
        } else if (existingCol) {
          existingCol.amount = Number(numAmount.toFixed(2));
          existingCol.paidAmount = Math.max(existingCol.paidAmount || 0, Number(numPaid.toFixed(2)));
          existingCol.balance = Math.max(
            0,
            Number((existingCol.amount - existingCol.paidAmount - (existingCol.discountAmount || 0) + (existingCol.fineAmount || 0)).toFixed(2))
          );
          existingCol.status =
            existingCol.balance <= 0 ? "Paid" : existingCol.paidAmount > 0 ? "Partial" : "Pending";
          if (parsedDueDate) existingCol.dueDate = parsedDueDate;
          await existingCol.save();
        } else {
          await FeeCollection.create({
            school,
            student: studentId,
            feeGroup: "Back Dues",
            feeCode: `Back Dues (${cleanSession})`,
            dueDate: parsedDueDate || new Date(),
            amount: Number(numAmount.toFixed(2)),
            paidAmount: Number(numPaid.toFixed(2)),
            discountAmount: 0,
            fineAmount: 0,
            balance,
            status: balance <= 0 ? "Paid" : numPaid > 0 ? "Partial" : "Pending",
            note: `${tag} ${String(reason || "Previous Session Back Dues").trim()}`,
            collectedBy: req.user?.id || school,
          });
        }
      }

      res.json({
        success: true,
        message: `Back dues updated to ₹${numAmount.toLocaleString("en-IN")} for ${studentName}`,
        data: {
          studentId: String(studentId),
          backDueId: String(backDue._id),
          backDueAmount: backDue.amount,
          paidAmount: backDue.paidAmount,
          balance: backDue.balance,
          dueDate: backDue.dueDate || null,
          reason: backDue.reason || "",
          backDueStatus: backDue.status,
          backDueUpdatedAt: backDue.updatedAt,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to update student back dues");
    }
  },
};
