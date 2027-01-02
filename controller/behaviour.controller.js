const mongoose = require("mongoose");
const BehaviourResource = require("../model/behaviourResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Student = require("../model/role/student.model");
const ClassModel = require("../model/class.model");
const SectionModel = require("../model/section.model");
const HumanResource = require("../model/humanResource.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const Teacher = require("../model/role/teacher.model");
const genericController = require("./genericResource.controller");
const { compareByRollAsc, sortByRollAsc } = require("../utils/studentRollSort");

const getSchoolId = (req) => req.user?.schoolId || req.user?.school || null;

const getPeriodStartDate = (period = "week") => {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  if (period === "month") {
    start.setDate(1);
    return start;
  }

  if (period === "term") {
    // Academic term starts in April (month index 3) of current/previous year
    const year = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    return new Date(year, 3, 1, 0, 0, 0, 0);
  }

  // Default: week (Monday to Sunday)
  const day = start.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  start.setDate(start.getDate() + diffToMonday);
  return start;
};

const classifyEntryPolarity = (data = {}) => {
  const rawType = String(
    data.type || data.polarity || data.flag || data.sentiment || data.categoryType || ""
  ).toLowerCase();
  if (rawType.includes("pos") || rawType === "merit" || rawType === "reward") return "positive";
  if (rawType.includes("neg") || rawType === "demerit" || rawType === "warning") return "negative";

  const pts = Number(data.points ?? data.score ?? 0);
  if (Number.isFinite(pts) && pts > 0) return "positive";
  if (Number.isFinite(pts) && pts < 0) return "negative";
  if (data.issue) return "negative";
  return "positive";
};

const getEntryPoints = (data = {}, polarity = "negative") => {
  const pts = Number(data.points ?? data.score);
  if (Number.isFinite(pts) && pts !== 0) return pts;
  return polarity === "positive" ? 1 : -1;
};

const isResolvedEscalation = (record) => {
  const status = String(record?.data?.status || record?.status || "").toLowerCase();
  return status === "resolved" || status === "closed" || status === "completed";
};

const buildStudentKeyMatch = (student) => {
  const id = String(student._id);
  const adm = String(student.admissionNo || "").trim().toLowerCase();
  const fullName = `${student.firstName || ""} ${student.lastName || ""}`.trim().toLowerCase();
  return { id, adm, fullName };
};

const matchesEntryToStudent = (entryData = {}, studentKeys) => {
  if (entryData.studentId && String(entryData.studentId) === studentKeys.id) return true;
  if (entryData.student && String(entryData.student) === studentKeys.id) return true;
  if (
    entryData.admissionNo &&
    studentKeys.adm &&
    String(entryData.admissionNo).trim().toLowerCase() === studentKeys.adm
  ) {
    return true;
  }
  if (
    entryData.studentName &&
    studentKeys.fullName &&
    String(entryData.studentName).trim().toLowerCase() === studentKeys.fullName
  ) {
    return true;
  }
  return false;
};

const aggregateStudentBehaviour = (students, logs, escalations) => {
  return students.map((student) => {
    const keys = buildStudentKeyMatch(student);
    const studentLogs = logs.filter((log) => matchesEntryToStudent(log.data || {}, keys));
    const studentEscalations = escalations.filter((esc) =>
      matchesEntryToStudent(esc.data || {}, keys)
    );

    let positive = 0;
    let negative = 0;
    let netScore = 0;

    studentLogs.forEach((log) => {
      const polarity = classifyEntryPolarity(log.data || {});
      if (polarity === "positive") positive += 1;
      else negative += 1;
      netScore += getEntryPoints(log.data || {}, polarity);
    });

    const activeEscalations = studentEscalations.filter((esc) => !isResolvedEscalation(esc));
    const highestEscalation = activeEscalations[0]?.data?.level || activeEscalations[0]?.data?.status || null;

    return {
      _id: student._id,
      firstName: student.firstName || "",
      lastName: student.lastName || "",
      name: `${student.firstName || ""} ${student.lastName || ""}`.trim(),
      photo: student.photo || "",
      classId: student.class?._id || student.class || null,
      className: student.class?.class_text || "-",
      section: student.section || "-",
      rollNumber: student.rollNumber || "-",
      admissionNo: student.admissionNo || "-",
      entries: studentLogs.length,
      positive,
      negative,
      netScore,
      escalationCount: activeEscalations.length,
      escalation: highestEscalation || (activeEscalations.length ? `${activeEscalations.length} Active` : "-"),
    };
  });
};

module.exports = {
  // Preserve existing generic CRUD endpoints for /:resource
  list: genericController.list("behaviour"),
  create: genericController.create("behaviour"),
  update: genericController.update("behaviour"),
  remove: genericController.remove("behaviour"),

  getMyDashboard: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const userId = req.user?.id || req.user?._id;
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });

      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const admissionFilter =
        roleUpper === "PARENT"
          ? { school, parentUser: userId }
          : { school, studentUser: userId };

      let admission = userId
        ? await StudentAdmission.findOne(admissionFilter).populate("class", "class_text class_num").lean().catch(() => null)
        : null;

      let studentDoc = null;
      if (!admission && roleUpper !== "PARENT" && userId && mongoose.Types.ObjectId.isValid(userId)) {
        studentDoc = await Student.findById(userId)
          .select("name email roll_number student_class")
          .populate("student_class", "class_text class_num")
          .lean()
          .catch(() => null);
        if (studentDoc) {
          const fallbackOr = [];
          if (studentDoc.email) fallbackOr.push({ email: studentDoc.email });
          if (studentDoc.roll_number) fallbackOr.push({ rollNumber: studentDoc.roll_number });
          if (fallbackOr.length > 0) {
            admission = await StudentAdmission.findOne({ school, $or: fallbackOr })
              .populate("class", "class_text class_num")
              .lean()
              .catch(() => null);
          }
        }
      }

      const studentIds = new Set(
        [userId, admission?._id, admission?.studentUser, studentDoc?._id].filter(Boolean).map(String)
      );
      const studentName = admission
        ? `${admission.firstName || ""} ${admission.lastName || ""}`.trim()
        : studentDoc?.name || req.user?.name || req.user?.username || "Student";
      const className = String(admission?.class?.class_text || studentDoc?.student_class?.class_text || "").trim();
      const section = String(admission?.section || "").trim();
      const admissionNo = String(admission?.admissionNo || "").trim();
      const rollNumber = String(admission?.rollNumber || studentDoc?.roll_number || "").trim();

      const nowYear = new Date().getFullYear();
      const defaultFrom = `${nowYear}-01-01`;
      const defaultTo = `${nowYear}-12-31`;
      const fromStr = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || "")) ? String(req.query.from) : defaultFrom;
      const toStr = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || "")) ? String(req.query.to) : defaultTo;

      const fromDate = new Date(`${fromStr}T00:00:00.000Z`);
      const toDate = new Date(`${toStr}T23:59:59.999Z`);

      const [logs, categoryDocs] = await Promise.all([
        BehaviourResource.find({
          school,
          resource: "quick-log",
          createdAt: { $gte: fromDate, $lte: toDate },
        })
          .sort({ createdAt: -1 })
          .limit(500)
          .lean()
          .catch(() => []),
        BehaviourResource.find({ school, resource: "categories" }).lean().catch(() => []),
      ]);

      const groupById = new Map();
      const groupByName = new Map();
      categoryDocs.forEach((doc) => {
        const d = doc.data || {};
        const groupName = String(d.group || d.categoryGroup || d.parentGroup || "General").trim() || "General";
        groupById.set(String(doc._id), groupName);
        if (d.name) groupByName.set(String(d.name).trim().toLowerCase(), groupName);
      });

      const matchKeys = {
        id: admission?._id ? String(admission._id) : "",
        adm: admissionNo.toLowerCase(),
        fullName: studentName.toLowerCase(),
      };

      const matchedLogs = logs.filter((log) => {
        const d = log.data || {};
        if (d.studentId && studentIds.has(String(d.studentId))) return true;
        if (d.student && studentIds.has(String(d.student))) return true;
        if (matchesEntryToStudent(d, matchKeys)) return true;
        return false;
      });

      let positive = 0;
      let negative = 0;
      let netScore = 0;
      const catAgg = new Map();

      const recentEntries = matchedLogs.map((log) => {
        const d = log.data || {};
        const polarity = classifyEntryPolarity(d);
        const score = getEntryPoints(d, polarity);
        if (polarity === "positive") positive += 1;
        else negative += 1;
        netScore += score;

        const tag = String(d.tag || d.category || d.name || "General").trim() || "General";
        const group =
          String(
            d.group ||
            d.categoryGroup ||
            (d.categoryId ? groupById.get(String(d.categoryId)) : "") ||
            groupByName.get(tag.toLowerCase()) ||
            "General"
          ).trim() || "General";

        const aggKey = `${group.toLowerCase()}|${tag.toLowerCase()}|${polarity}`;
        if (!catAgg.has(aggKey)) {
          catAgg.set(aggKey, {
            group,
            tag,
            type: polarity === "positive" ? "Positive" : "Negative",
            entries: 0,
            scoreSum: 0,
          });
        }
        const bucket = catAgg.get(aggKey);
        bucket.entries += 1;
        bucket.scoreSum += score;

        return {
          _id: String(log._id),
          date: d.date || log.createdAt,
          group,
          tag,
          type: polarity === "positive" ? "Positive" : "Negative",
          score,
          by: String(d.teacherName || d.loggedBy || "Staff").trim() || "Staff",
          note: String(d.note || d.remarks || "").trim(),
        };
      });

      const byCategory = Array.from(catAgg.values()).sort(
        (a, b) => b.entries - a.entries || Math.abs(b.scoreSum) - Math.abs(a.scoreSum)
      );

      return res.json({
        success: true,
        data: {
          student: {
            name: studentName,
            className,
            section,
            admissionNo,
            rollNumber,
          },
          range: { from: fromStr, to: toStr },
          summary: {
            netScore,
            positive,
            negative,
            totalEntries: recentEntries.length,
          },
          byCategory,
          recentEntries,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load behaviour dashboard", error: error.message });
    }
  },

  getMyTickets: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const userId = req.user?.id || req.user?._id;
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });

      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const admissionFilter =
        roleUpper === "PARENT"
          ? { school, parentUser: userId }
          : { school, studentUser: userId };

      let admission = userId
        ? await StudentAdmission.findOne(admissionFilter).populate("class", "class_text class_num").lean().catch(() => null)
        : null;

      let studentDoc = null;
      if (!admission && roleUpper !== "PARENT" && userId && mongoose.Types.ObjectId.isValid(userId)) {
        studentDoc = await Student.findById(userId)
          .select("name email roll_number student_class")
          .populate("student_class", "class_text class_num")
          .lean()
          .catch(() => null);
        if (studentDoc) {
          const fallbackOr = [];
          if (studentDoc.email) fallbackOr.push({ email: studentDoc.email });
          if (studentDoc.roll_number) fallbackOr.push({ rollNumber: studentDoc.roll_number });
          if (fallbackOr.length > 0) {
            admission = await StudentAdmission.findOne({ school, $or: fallbackOr })
              .populate("class", "class_text class_num")
              .lean()
              .catch(() => null);
          }
        }
      }

      const studentIds = new Set(
        [userId, admission?._id, admission?.studentUser, studentDoc?._id].filter(Boolean).map(String)
      );
      const studentName = admission
        ? `${admission.firstName || ""} ${admission.lastName || ""}`.trim()
        : studentDoc?.name || req.user?.name || req.user?.username || "Student";
      const className = String(admission?.class?.class_text || studentDoc?.student_class?.class_text || "").trim();
      const section = String(admission?.section || "").trim();
      const admissionNo = String(admission?.admissionNo || "").trim();

      const allTickets = await BehaviourResource.find({
        school,
        resource: { $in: ["escalation-tickets", "my-escalations"] },
      })
        .sort({ createdAt: -1 })
        .limit(300)
        .lean()
        .catch(() => []);

      const matchKeys = {
        id: admission?._id ? String(admission._id) : "",
        adm: admissionNo.toLowerCase(),
        fullName: studentName.toLowerCase(),
      };

      const sharedTickets = allTickets
        .filter((doc) => {
          const d = doc.data || {};
          const belongs =
            (d.studentId && studentIds.has(String(d.studentId))) ||
            (d.student && studentIds.has(String(d.student))) ||
            matchesEntryToStudent(d, matchKeys);
          if (!belongs) return false;
          return Boolean(d.showToParent) || Boolean(d.sharedWithStudent);
        })
        .map((doc) => {
          const d = doc.data || {};
          const rawStatus = String(d.status || doc.status || "Open");
          const status = rawStatus.toLowerCase() === "closed" || rawStatus.toLowerCase() === "resolved" ? "Closed" : "Open";
          return {
            _id: String(doc._id),
            ticketNo: String(d.ticketNo || `TKT-${String(doc._id).slice(-4).toUpperCase()}`),
            category: String(d.category || "Behaviour").trim() || "Behaviour",
            message: String(d.message || d.note || "").trim(),
            status,
            raisedBy: String(d.raisedBy || d.teacherName || "School Staff").trim() || "School Staff",
            escalationHeads: Array.isArray(d.escalationHeads) ? d.escalationHeads : [],
            attachments: Array.isArray(d.attachments) ? d.attachments : [],
            createdAt: doc.createdAt,
            updatedAt: doc.updatedAt || doc.createdAt,
          };
        });

      const closed = sharedTickets.filter((t) => t.status === "Closed").length;
      const summary = {
        total: sharedTickets.length,
        open: sharedTickets.length - closed,
        closed,
      };

      return res.json({
        success: true,
        data: {
          student: {
            name: studentName,
            className,
            section,
            admissionNo,
          },
          summary,
          tickets: sharedTickets,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load behaviour tickets", error: error.message });
    }
  },

  getDashboard: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const period = ["week", "month", "term"].includes(req.query.period)
        ? req.query.period
        : "week";
      const startDate = getPeriodStartDate(period);
      const termStartDate = getPeriodStartDate("term");

      const [
        allLogs,
        allTickets,
        allMyEscalations,
        escalationLevels,
        categories,
        totalEnrolled,
        students,
        classes,
        sections,
      ] = await Promise.all([
        BehaviourResource.find({
          school,
          resource: "quick-log",
          createdAt: { $gte: startDate },
        })
          .sort({ createdAt: -1 })
          .lean(),
        BehaviourResource.find({
          school,
          resource: "escalation-tickets",
          createdAt: { $gte: startDate },
        }).lean(),
        BehaviourResource.find({
          school,
          resource: "my-escalations",
          createdAt: { $gte: startDate },
        }).lean(),
        BehaviourResource.find({ school, resource: "escalation-levels" }).lean(),
        BehaviourResource.find({ school, resource: "categories" }).lean(),
        StudentAdmission.countDocuments({
          school,
          studentStatus: { $ne: "INACTIVE" },
        }),
        StudentAdmission.find({ school, studentStatus: { $ne: "INACTIVE" } })
          .select("firstName lastName class section rollNumber admissionNo")
          .populate("class", "class_text class_num")
          .lean(),
        ClassModel.find({ school }).sort({ class_num: 1, class_text: 1 }).lean(),
        SectionModel.find({ school, active: true }).sort({ position: 1, name: 1 }).lean(),
      ]);

      const termEscalations = await BehaviourResource.find({
        school,
        resource: { $in: ["escalation-tickets", "my-escalations"] },
        createdAt: { $gte: termStartDate },
      }).lean();

      const combinedEscalations = [...allTickets, ...allMyEscalations];
      const activeEscalations = combinedEscalations.filter((item) => !isResolvedEscalation(item));
      const resolvedEscalations = combinedEscalations.filter((item) => isResolvedEscalation(item));

      let positiveFlags = 0;
      let negativeFlags = 0;
      const loggedStudentsSet = new Set();
      const categoryMap = new Map();
      const positiveTagMap = new Map();
      const negativeTagMap = new Map();
      const tagFrequencyMap = new Map();
      const teacherMap = new Map();
      const classHeatmapMap = new Map();

      const studentLookup = new Map();
      students.forEach((s) => {
        studentLookup.set(String(s._id), s);
        if (s.admissionNo) studentLookup.set(String(s.admissionNo).trim().toLowerCase(), s);
        const full = `${s.firstName || ""} ${s.lastName || ""}`.trim().toLowerCase();
        if (full) studentLookup.set(full, s);
      });

      const weekDays = ["Mon", "Tue", "Wed", "Thu", "Fri"];
      const volumeByDay = weekDays.map((day) => ({ label: day, positive: 0, negative: 0 }));
      const peakDaysOrder = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
      const peakDaysCount = Object.fromEntries(peakDaysOrder.map((d) => [d, 0]));

      allLogs.forEach((log) => {
        const data = log.data || {};
        const polarity = classifyEntryPolarity(data);
        const points = getEntryPoints(data, polarity);
        if (polarity === "positive") positiveFlags += 1;
        else negativeFlags += 1;

        const studentRef =
          data.studentId ||
          data.student ||
          (data.admissionNo && String(data.admissionNo).trim().toLowerCase()) ||
          (data.studentName && String(data.studentName).trim().toLowerCase());
        if (studentRef) loggedStudentsSet.add(String(studentRef));

        const matchedStudent =
          studentLookup.get(String(data.studentId || data.student || "")) ||
          studentLookup.get(String(data.admissionNo || "").trim().toLowerCase()) ||
          studentLookup.get(String(data.studentName || "").trim().toLowerCase());

        const categoryName = String(data.category || data.issue || "General").trim() || "General";
        const catStats = categoryMap.get(categoryName) || {
          name: categoryName,
          count: 0,
          positive: 0,
          negative: 0,
          netScore: 0,
        };
        catStats.count += 1;
        if (polarity === "positive") catStats.positive += 1;
        else catStats.negative += 1;
        catStats.netScore += points;
        categoryMap.set(categoryName, catStats);

        const tags = Array.isArray(data.tags)
          ? data.tags
          : data.tag
            ? [data.tag]
            : [categoryName];
        tags.forEach((rawTag) => {
          const tag = String(rawTag || "").trim();
          if (!tag) return;
          tagFrequencyMap.set(tag, (tagFrequencyMap.get(tag) || 0) + 1);
          if (polarity === "positive") {
            positiveTagMap.set(tag, (positiveTagMap.get(tag) || 0) + 1);
          } else {
            negativeTagMap.set(tag, (negativeTagMap.get(tag) || 0) + 1);
          }
        });

        const teacherName = String(data.teacherName || data.loggedBy || "Staff").trim();
        const tEntry = teacherMap.get(teacherName) || {
          name: teacherName,
          total: 0,
          positive: 0,
          negative: 0,
          categories: {},
        };
        tEntry.total += 1;
        if (polarity === "positive") tEntry.positive += 1;
        else tEntry.negative += 1;
        tEntry.categories[categoryName] = (tEntry.categories[categoryName] || 0) + 1;
        teacherMap.set(teacherName, tEntry);

        const classLabel =
          matchedStudent?.class?.class_text || data.className || "";
        const sectionLabel = matchedStudent?.section || data.section || "";
        if (classLabel) {
          const key = sectionLabel ? `${classLabel} - ${sectionLabel}` : classLabel;
          const heat = classHeatmapMap.get(key) || {
            label: key,
            className: classLabel,
            section: sectionLabel,
            entries: 0,
            netScore: 0,
          };
          heat.entries += 1;
          heat.netScore += points;
          classHeatmapMap.set(key, heat);
        }

        const created = new Date(log.createdAt || Date.now());
        const jsDay = created.getDay(); // 0=Sun..6=Sat
        const dayIndexFromMon = jsDay === 0 ? 6 : jsDay - 1;
        const peakKey = peakDaysOrder[dayIndexFromMon];
        if (peakKey) peakDaysCount[peakKey] += 1;
        if (dayIndexFromMon >= 0 && dayIndexFromMon < 5) {
          if (polarity === "positive") volumeByDay[dayIndexFromMon].positive += 1;
          else volumeByDay[dayIndexFromMon].negative += 1;
        }
      });

      const studentAggregates = aggregateStudentBehaviour(
        students,
        allLogs,
        combinedEscalations
      );

      const topPerformingStudents = studentAggregates
        .filter((s) => s.entries > 0 && s.netScore > 0)
        .sort((a, b) => b.netScore - a.netScore || b.positive - a.positive)
        .slice(0, 5);

      const needsAttention = studentAggregates
        .filter((s) => s.negative > 0)
        .sort((a, b) => b.negative - a.negative || a.netScore - b.netScore)
        .slice(0, 5);

      const totalEntries = allLogs.length;
      const positivePct = totalEntries ? Math.round((positiveFlags / totalEntries) * 100) : 0;
      const negativePct = totalEntries ? Math.round((negativeFlags / totalEntries) * 100) : 0;

      const termMonths = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const escalationTrendTerm = termMonths.map((month, idx) => {
        const monthNumber = idx + 3; // April = 3 .. Dec = 11
        const count = termEscalations.filter(
          (esc) => new Date(esc.createdAt || Date.now()).getMonth() === monthNumber
        ).length;
        return { label: month, count };
      });

      const levelsSummary = escalationLevels.map((lvl) => {
        const levelName = lvl.data?.level || lvl.data?.name || "Level";
        const matchingTickets = combinedEscalations.filter(
          (t) =>
            String(t.data?.level || "").toLowerCase() === String(levelName).toLowerCase()
        );
        return {
          _id: lvl._id,
          level: levelName,
          description: lvl.data?.description || "",
          status: lvl.data?.status || lvl.status || "Active",
          activeCount: matchingTickets.filter((t) => !isResolvedEscalation(t)).length,
          resolvedCount: matchingTickets.filter((t) => isResolvedEscalation(t)).length,
        };
      });

      const teacherLoggingPatterns = Array.from(teacherMap.values()).map((t) => ({
        name: t.name,
        total: t.total,
        positive: t.positive,
        negative: t.negative,
        breakdown: Object.entries(t.categories).map(([cat, count]) => ({
          category: cat,
          count,
          percentage: t.total ? Math.round((count / t.total) * 100) : 0,
        })),
      }));

      return res.json({
        success: true,
        data: {
          period,
          overview: {
            totalEntries,
            positiveFlags,
            positivePct,
            negativeFlags,
            negativePct,
            escalationsActive: activeEscalations.length,
            studentsLogged: loggedStudentsSet.size,
            totalEnrolled,
            categoryBreakdown: Array.from(categoryMap.values()).sort(
              (a, b) => Math.abs(b.netScore) - Math.abs(a.netScore)
            ),
            topPerformingStudents,
            needsAttention,
            classHeatmap: Array.from(classHeatmapMap.values()),
          },
          escalations: {
            resolvedCount: resolvedEscalations.length,
            activeCount: activeEscalations.length,
            levels: levelsSummary,
          },
          categoryAnalysis: {
            positiveTags: Array.from(positiveTagMap.entries())
              .map(([tag, count]) => ({ tag, count }))
              .sort((a, b) => b.count - a.count),
            negativeTags: Array.from(negativeTagMap.entries())
              .map(([tag, count]) => ({ tag, count }))
              .sort((a, b) => b.count - a.count),
            teacherLoggingPatterns,
            tagFrequency: Array.from(tagFrequencyMap.entries())
              .map(([tag, count]) => ({ tag, count }))
              .sort((a, b) => b.count - a.count),
            configuredCategories: categories.length,
          },
          trends: {
            volumeSeries: volumeByDay,
            teacherLoggingActivity: Array.from(teacherMap.values()).sort(
              (a, b) => b.total - a.total
            ),
            peakLoggingDays: peakDaysOrder.map((day) => ({
              day,
              count: peakDaysCount[day] || 0,
            })),
            escalationTrendTerm,
          },
          filters: {
            classes: classes.map((c) => ({
              _id: c._id,
              class_text: c.class_text,
              class_num: c.class_num,
            })),
            sections: sections.map((s) => ({
              _id: s._id,
              name: s.name,
            })),
          },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load behaviour dashboard",
        error: error.message,
      });
    }
  },

  getDashboardStudents: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const period = ["week", "month", "term"].includes(req.query.period)
        ? req.query.period
        : "week";
      const startDate = getPeriodStartDate(period);

      const {
        classId = "",
        section = "",
        rollNo = "",
        admissionNo = "",
        search = "",
        behaviourStatus = "",
        sortBy = "rollNumber",
        sortDir = "asc",
        page = "1",
        limit = "20",
      } = req.query;

      const studentFilter = {
        school,
        studentStatus: { $ne: "INACTIVE" },
      };

      if (classId) studentFilter.class = classId;
      if (section) studentFilter.section = section;
      if (rollNo && String(rollNo).trim()) {
        studentFilter.rollNumber = { $regex: String(rollNo).trim(), $options: "i" };
      }
      if (admissionNo && String(admissionNo).trim()) {
        studentFilter.admissionNo = { $regex: String(admissionNo).trim(), $options: "i" };
      }
      if (search && String(search).trim()) {
        const needle = String(search).trim();
        studentFilter.$or = [
          { firstName: { $regex: needle, $options: "i" } },
          { lastName: { $regex: needle, $options: "i" } },
          { admissionNo: { $regex: needle, $options: "i" } },
          { rollNumber: { $regex: needle, $options: "i" } },
        ];
      }

      const [students, logs, tickets, myEscalations] = await Promise.all([
        StudentAdmission.find(studentFilter)
          .select("firstName lastName photo class section rollNumber admissionNo")
          .populate("class", "class_text class_num")
          .lean(),
        BehaviourResource.find({
          school,
          resource: "quick-log",
          createdAt: { $gte: startDate },
        }).lean(),
        BehaviourResource.find({
          school,
          resource: "escalation-tickets",
          createdAt: { $gte: startDate },
        }).lean(),
        BehaviourResource.find({
          school,
          resource: "my-escalations",
          createdAt: { $gte: startDate },
        }).lean(),
      ]);

      let rows = aggregateStudentBehaviour(students, logs, [...tickets, ...myEscalations]);

      if (behaviourStatus === "Needs Attention") {
        rows = rows.filter((r) => r.negative > 0 || r.netScore < 0);
      } else if (behaviourStatus === "Escalated") {
        rows = rows.filter((r) => r.escalationCount > 0);
      } else if (behaviourStatus === "Top Performers") {
        rows = rows.filter((r) => r.netScore > 0 || r.positive > 0);
      }

      const dir = sortDir === "desc" ? -1 : 1;
      rows.sort((a, b) => {
        if (sortBy === "rollNumber" || sortBy === "rollNo") {
          return compareByRollAsc(a, b, { dir });
        }
        if (sortBy === "class") {
          return a.className.localeCompare(b.className) * dir;
        }
        if (sortBy === "entries") {
          return (a.entries - b.entries) * dir;
        }
        if (sortBy === "netScore") {
          return (a.netScore - b.netScore) * dir;
        }
        if (sortBy === "escalation") {
          return (a.escalationCount - b.escalationCount) * dir;
        }
        if (sortBy === "name") {
          return a.name.localeCompare(b.name) * dir;
        }
        return compareByRollAsc(a, b, { dir });
      });

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
      const total = rows.length;
      const totalPages = Math.max(1, Math.ceil(total / limitNum));
      const safePage = Math.min(pageNum, totalPages);
      const startIndex = (safePage - 1) * limitNum;
      const paginated = rows.slice(startIndex, startIndex + limitNum);

      return res.json({
        success: true,
        data: {
          students: paginated,
          total,
          page: safePage,
          limit: limitNum,
          totalPages,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load student behaviour profiles",
        error: error.message,
      });
    }
  },

  getQuickLogOptions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { classId = "", section = "", search = "" } = req.query;

      const studentFilter = {
        school,
        studentStatus: { $ne: "INACTIVE" },
      };
      if (classId) studentFilter.class = classId;
      if (section) studentFilter.section = section;
      const trimmedSearch = String(search || "").trim();
      if (trimmedSearch) {
        studentFilter.$or = [
          { firstName: { $regex: trimmedSearch, $options: "i" } },
          { lastName: { $regex: trimmedSearch, $options: "i" } },
          { admissionNo: { $regex: trimmedSearch, $options: "i" } },
          { username: { $regex: trimmedSearch, $options: "i" } },
          { fatherName: { $regex: trimmedSearch, $options: "i" } },
        ];
      }
      const studentLimit = trimmedSearch ? 50 : 20;

      const [classes, sections, students, totalStudents, categories] = await Promise.all([
        ClassModel.find({ school }).sort({ class_num: 1, class_text: 1 }).lean(),
        SectionModel.find({ school, active: true }).sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.find(studentFilter)
          .select("firstName lastName username photo class section rollNumber admissionNo fatherName")
          .populate("class", "class_text class_num")
          .lean(),
        StudentAdmission.countDocuments(studentFilter),
        BehaviourResource.find({ school, resource: "categories" }).sort({ createdAt: 1 }).lean(),
      ]);

      const activeCategories = categories.filter(
        (c) => c.status !== "Inactive" && c.data?.active !== false
      );

      return res.json({
        success: true,
        data: {
          classes: classes.map((c) => ({
            _id: c._id,
            class_text: c.class_text,
            class_num: c.class_num,
          })),
          sections: sections.map((s) => ({
            _id: s._id,
            name: s.name,
          })),
          totalStudents,
          students: sortByRollAsc(students).slice(0, studentLimit).map((s) => ({
            _id: s._id,
            name: `${s.firstName || ""} ${s.lastName || ""}`.trim(),
            firstName: s.firstName || "",
            lastName: s.lastName || "",
            photo: s.photo || "",
            classId: s.class?._id || s.class || null,
            className: s.class?.class_text || "",
            section: s.section || "",
            rollNumber: s.rollNumber || "",
            admissionNo: s.admissionNo || "",
            fatherName: s.fatherName || "",
          })),
          categories: activeCategories,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load quick log options",
        error: error.message,
      });
    }
  },

  createQuickLogEntry: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { studentId, categoryId, category, type, points, note } = req.body || {};

      if (!studentId) {
        return res.status(400).json({ success: false, message: "Please select a student" });
      }
      if (!category && !categoryId) {
        return res.status(400).json({ success: false, message: "Please pick a behaviour tag" });
      }

      const student = await StudentAdmission.findOne({ _id: studentId, school })
        .populate("class", "class_text")
        .lean();

      if (!student) {
        return res.status(404).json({ success: false, message: "Student not found" });
      }

      let categoryDoc = null;
      if (categoryId) {
        categoryDoc = await BehaviourResource.findOne({
          _id: categoryId,
          school,
          resource: "categories",
        }).lean();
      }

      const catData = categoryDoc?.data || {};
      const resolvedCategory = String(category || catData.name || "General").trim();
      const rawType = String(type || catData.type || "Negative").toLowerCase();
      const polarity = rawType.includes("pos") ? "positive" : "negative";
      const parsedPoints = Number(points ?? catData.points ?? (polarity === "positive" ? 1 : -1));
      const resolvedPoints = Number.isFinite(parsedPoints)
        ? parsedPoints
        : polarity === "positive"
          ? 1
          : -1;

      const record = await BehaviourResource.create({
        school,
        resource: "quick-log",
        data: {
          studentId: student._id,
          studentName: `${student.firstName || ""} ${student.lastName || ""}`.trim(),
          admissionNo: student.admissionNo || "",
          classId: student.class?._id || student.class || null,
          className: student.class?.class_text || "",
          section: student.section || "",
          fatherName: student.fatherName || "",
          categoryId: categoryDoc?._id || null,
          category: resolvedCategory,
          tag: resolvedCategory,
          type: polarity,
          points: resolvedPoints,
          note: typeof note === "string" ? note.trim() : "",
          teacherName: req.user?.name || req.user?.username || req.user?.role || "Staff",
          status: "Logged",
        },
        status: "Active",
        createdBy: req.user?.id || req.user?._id || null,
      });

      return res.status(201).json({
        success: true,
        data: record,
        message: "Behaviour entry saved successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to save behaviour entry",
        error: error.message,
      });
    }
  },

  getEscalationTickets: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { status = "All", search = "" } = req.query;

      const [allTickets, classes, sections, students, categories, staffRecords] = await Promise.all([
        BehaviourResource.find({ school, resource: "escalation-tickets" })
          .sort({ createdAt: -1 })
          .lean(),
        ClassModel.find({ school }).sort({ class_num: 1, class_text: 1 }).lean(),
        SectionModel.find({ school, active: true }).sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.find({ school, studentStatus: { $ne: "INACTIVE" } })
          .select("firstName lastName class section rollNumber admissionNo")
          .populate("class", "class_text class_num")
          .sort({ firstName: 1, lastName: 1 })
          .lean(),
        BehaviourResource.find({ school, resource: "categories" }).sort({ createdAt: 1 }).lean(),
        HumanResource.find({ school, resource: "add-staff" }).lean(),
      ]);

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const openCount = allTickets.filter(
        (t) => String(t.data?.status || t.status || "Open").toLowerCase() !== "closed"
      ).length;
      const closedCount = allTickets.filter(
        (t) => String(t.data?.status || t.status || "").toLowerCase() === "closed"
      ).length;
      const todayCount = allTickets.filter(
        (t) => new Date(t.createdAt) >= todayStart
      ).length;

      let filtered = allTickets;
      if (status === "Open") {
        filtered = filtered.filter(
          (t) => String(t.data?.status || t.status || "Open").toLowerCase() !== "closed"
        );
      } else if (status === "Closed") {
        filtered = filtered.filter(
          (t) => String(t.data?.status || t.status || "").toLowerCase() === "closed"
        );
      }

      if (search && String(search).trim()) {
        const needle = String(search).trim().toLowerCase();
        filtered = filtered.filter((t) => {
          const d = t.data || {};
          return (
            String(d.ticketNo || "").toLowerCase().includes(needle) ||
            String(d.studentName || "").toLowerCase().includes(needle) ||
            String(d.message || "").toLowerCase().includes(needle) ||
            String(d.category || "").toLowerCase().includes(needle)
          );
        });
      }

      const escalationHeads = staffRecords
        .map((s) => {
          const d = s.data || {};
          const fullName =
            d.name ||
            `${d.firstName || ""} ${d.lastName || ""}`.trim() ||
            d.staffName ||
            "";
          if (!fullName) return null;
          return {
            _id: s._id,
            name: fullName,
            role: d.designation || d.role || d.department || "Staff",
          };
        })
        .filter(Boolean);

      return res.json({
        success: true,
        data: {
          tickets: filtered,
          summary: {
            total: allTickets.length,
            open: openCount,
            closed: closedCount,
            today: todayCount,
          },
          options: {
            classes: classes.map((c) => ({
              _id: c._id,
              class_text: c.class_text,
              class_num: c.class_num,
            })),
            sections: sections.map((s) => ({
              _id: s._id,
              name: s.name,
            })),
            students: sortByRollAsc(students).map((s) => ({
              _id: s._id,
              name: `${s.firstName || ""} ${s.lastName || ""}`.trim(),
              classId: s.class?._id || s.class || null,
              className: s.class?.class_text || "",
              section: s.section || "",
              rollNumber: s.rollNumber || "",
              admissionNo: s.admissionNo || "",
            })),
            categories,
            escalationHeads,
          },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load escalation tickets",
        error: error.message,
      });
    }
  },

  raiseEscalationTicket: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const {
        studentId,
        categoryId,
        category,
        message,
        showToParent = false,
        escalationHeads = [],
        attachments = [],
      } = req.body || {};

      if (!studentId) {
        return res.status(400).json({ success: false, message: "Student is required" });
      }
      if (!category && !categoryId) {
        return res.status(400).json({ success: false, message: "Behaviour Category is required" });
      }
      if (!message || !String(message).trim()) {
        return res.status(400).json({ success: false, message: "Message is required" });
      }

      const student = await StudentAdmission.findOne({ _id: studentId, school })
        .populate("class", "class_text")
        .lean();

      if (!student) {
        return res.status(404).json({ success: false, message: "Student not found" });
      }

      let resolvedCategory = String(category || "").trim();
      if (categoryId && !resolvedCategory) {
        const catDoc = await BehaviourResource.findOne({
          _id: categoryId,
          school,
          resource: "categories",
        }).lean();
        resolvedCategory = catDoc?.data?.name || "General";
      }

      const existingCount = await BehaviourResource.countDocuments({
        school,
        resource: "escalation-tickets",
      });
      const ticketNo = `TKT-${String(existingCount + 1).padStart(4, "0")}`;

      const record = await BehaviourResource.create({
        school,
        resource: "escalation-tickets",
        data: {
          ticketNo,
          studentId: student._id,
          studentName: `${student.firstName || ""} ${student.lastName || ""}`.trim(),
          admissionNo: student.admissionNo || "",
          classId: student.class?._id || student.class || null,
          className: student.class?.class_text || "",
          section: student.section || "",
          categoryId: categoryId || null,
          category: resolvedCategory,
          message: String(message).trim(),
          showToParent: Boolean(showToParent),
          escalationHeads: Array.isArray(escalationHeads) ? escalationHeads : [],
          attachments: Array.isArray(attachments) ? attachments : [],
          status: "Open",
          raisedBy: req.user?.name || req.user?.username || req.user?.role || "Staff",
        },
        status: "Open",
        createdBy: req.user?.id || req.user?._id || null,
      });

      return res.status(201).json({
        success: true,
        data: record,
        message: "Escalation ticket raised successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to raise escalation ticket",
        error: error.message,
      });
    }
  },

  updateEscalationTicketStatus: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { id } = req.params;
      const { status } = req.body || {};
      const nextStatus = status === "Closed" ? "Closed" : "Open";

      const existing = await BehaviourResource.findOne({
        _id: id,
        school,
        resource: "escalation-tickets",
      }).lean();

      if (!existing) {
        return res.status(404).json({ success: false, message: "Ticket not found" });
      }

      const updated = await BehaviourResource.findOneAndUpdate(
        { _id: id, school, resource: "escalation-tickets" },
        {
          status: nextStatus,
          data: {
            ...(existing.data || {}),
            status: nextStatus,
            resolvedAt: nextStatus === "Closed" ? new Date().toISOString() : null,
            closedBy:
              nextStatus === "Closed"
                ? req.user?.name || req.user?.username || req.user?.role || "Staff"
                : null,
          },
        },
        { new: true }
      );

      return res.json({
        success: true,
        data: updated,
        message: `Ticket marked as ${nextStatus}`,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to update ticket status",
        error: error.message,
      });
    }
  },

  getScoreReport: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const {
        classId = "",
        section = "",
        board = "",
        category = "",
        fromDate = "",
        toDate = "",
        minPositive = "",
        maxNegative = "",
        polarity = "Any",
      } = req.query;

      const studentFilter = {
        school,
        studentStatus: { $ne: "INACTIVE" },
      };
      if (classId) studentFilter.class = classId;
      if (section) studentFilter.section = section;
      if (board) {
        studentFilter.$or = [
          { board: { $regex: `^${String(board).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { curriculumBoard: { $regex: `^${String(board).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ];
      }

      const logFilter = { school, resource: "quick-log" };
      if (fromDate || toDate) {
        logFilter.createdAt = {};
        if (fromDate) logFilter.createdAt.$gte = new Date(fromDate);
        if (toDate) {
          const end = new Date(toDate);
          end.setHours(23, 59, 59, 999);
          logFilter.createdAt.$lte = end;
        }
      }

      const [students, rawLogs, classes, sections, studentSections, categories, boardDocs] = await Promise.all([
        StudentAdmission.find(studentFilter)
          .select("firstName lastName class section rollNumber admissionNo")
          .populate("class", "class_text class_num")
          .sort({ firstName: 1, lastName: 1 })
          .lean(),
        BehaviourResource.find(logFilter).lean(),
        ClassModel.find({ school }).sort({ class_num: 1, class_text: 1 }).lean(),
        SectionModel.find({ school, active: true }).sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: [null, ""] } }),
        BehaviourResource.find({ school, resource: "categories" }).sort({ createdAt: 1 }).lean(),
        MasterConfiguration.find({ school, module: "boards", active: { $ne: false } })
          .select("name data")
          .sort({ name: 1 })
          .lean(),
      ]);

      const activeCategories = categories.filter(
        (c) => c.status !== "Inactive" && c.data?.active !== false
      );

      const sectionNamesSet = new Set([
        ...sections.map((s) => String(s.name || "").trim()).filter(Boolean),
        ...studentSections.map((s) => String(s || "").trim()).filter(Boolean),
      ]);
      const dynamicSections = [...sectionNamesSet].map((name) => ({ _id: name, name }));

      const categoryNamesSet = new Set([
        ...activeCategories.map((c) => String(c.data?.name || c.name || "").trim()).filter(Boolean),
        ...rawLogs.map((l) => String(l.data?.category || "").trim()).filter(Boolean),
      ]);
      const dynamicCategories = [...categoryNamesSet].map((name) => ({ _id: name, name }));

      const dynamicBoards = [
        ...new Set(
          boardDocs
            .map((b) => String(b.name || b.data?.name || b.data?.shortCode || "").trim())
            .filter(Boolean)
        ),
      ];

      const logs = category
        ? rawLogs.filter(
            (l) =>
              String(l.data?.category || "").toLowerCase() === String(category).toLowerCase()
          )
        : rawLogs;

      let rows = aggregateStudentBehaviour(students, logs, []).map((s) => ({
        _id: s._id,
        roll: s.rollNumber,
        student: s.name,
        admissionNo: s.admissionNo,
        className: s.className,
        section: s.section,
        positive: s.positive,
        negative: s.negative,
        overall: s.netScore,
        entries: s.entries,
      }));

      if (minPositive !== "" && Number.isFinite(Number(minPositive))) {
        rows = rows.filter((r) => r.positive >= Number(minPositive));
      }
      if (maxNegative !== "" && Number.isFinite(Number(maxNegative))) {
        rows = rows.filter((r) => r.negative <= Number(maxNegative));
      }
      if (polarity === "Positive Only") {
        rows = rows.filter((r) => r.positive > 0 && r.negative === 0);
      } else if (polarity === "Negative Only") {
        rows = rows.filter((r) => r.negative > 0 && r.positive === 0);
      } else if (polarity === "Has Entries") {
        rows = rows.filter((r) => r.entries > 0);
      }

      rows = sortByRollAsc(rows);

      return res.json({
        success: true,
        data: {
          rows,
          options: {
            classes: classes.map((c) => ({
              _id: c._id,
              class_text: c.class_text,
              class_num: c.class_num,
            })),
            sections: dynamicSections,
            categories: dynamicCategories,
            boards: dynamicBoards,
          },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to generate score report",
        error: error.message,
      });
    }
  },

  getConductReport: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const {
        classId = "",
        section = "",
        status = "",
        category = "",
        user = "",
        fromDate = "",
        toDate = "",
      } = req.query;

      const ticketFilter = { school, resource: "escalation-tickets" };
      if (fromDate || toDate) {
        ticketFilter.createdAt = {};
        if (fromDate) ticketFilter.createdAt.$gte = new Date(fromDate);
        if (toDate) {
          const end = new Date(toDate);
          end.setHours(23, 59, 59, 999);
          ticketFilter.createdAt.$lte = end;
        }
      }

      const [tickets, allSchoolTickets, classes, sections, studentSections, categories, staffRecords, teachers] = await Promise.all([
        BehaviourResource.find(ticketFilter).sort({ createdAt: -1 }).lean(),
        BehaviourResource.find({ school, resource: "escalation-tickets" })
          .select("status data.status data.category data.raisedBy data.escalationHeads")
          .lean(),
        ClassModel.find({ school }).sort({ class_num: 1, class_text: 1 }).lean(),
        SectionModel.find({ school, active: true }).sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: [null, ""] } }),
        BehaviourResource.find({ school, resource: "categories" }).sort({ createdAt: 1 }).lean(),
        HumanResource.find({
          school,
          resource: { $in: ["add-staff", "manage-staff"] },
          status: { $ne: "Inactive" },
        })
          .select("data")
          .lean(),
        Teacher.find({ school }).select("name").lean(),
      ]);

      let rows = tickets.map((t) => {
        const d = t.data || {};
        return {
          _id: t._id,
          ticketNo: d.ticketNo || "-",
          student: d.studentName || "-",
          classId: d.classId ? String(d.classId) : "",
          className: d.className || "-",
          section: d.section || "-",
          category: d.category || "-",
          message: d.message || "-",
          status: d.status || t.status || "Open",
          raisedBy: d.raisedBy || "Staff",
          escalatedTo: Array.isArray(d.escalationHeads) ? d.escalationHeads.join(", ") : "-",
          created: t.createdAt,
          closedBy: d.closedBy || "-",
          closedOn: d.resolvedAt || null,
        };
      });

      if (classId) {
        rows = rows.filter((r) => r.classId === String(classId));
      }
      if (section) {
        rows = rows.filter((r) => r.section === section);
      }
      if (status && status !== "All") {
        rows = rows.filter((r) => String(r.status).toLowerCase() === status.toLowerCase());
      }
      if (category) {
        rows = rows.filter((r) => String(r.category).toLowerCase() === category.toLowerCase());
      }
      if (user) {
        rows = rows.filter(
          (r) =>
            String(r.raisedBy).toLowerCase().includes(user.toLowerCase()) ||
            String(r.escalatedTo).toLowerCase().includes(user.toLowerCase())
        );
      }

      const sectionNamesSet = new Set([
        ...sections.map((s) => String(s.name || "").trim()).filter(Boolean),
        ...studentSections.map((s) => String(s || "").trim()).filter(Boolean),
      ]);
      const dynamicSections = [...sectionNamesSet].map((name) => ({ _id: name, name }));

      const activeCategories = categories.filter(
        (c) => c.status !== "Inactive" && c.data?.active !== false
      );
      const categoryNamesSet = new Set([
        ...activeCategories.map((c) => String(c.data?.name || c.name || "").trim()).filter(Boolean),
        ...allSchoolTickets.map((t) => String(t.data?.category || "").trim()).filter(Boolean),
      ]);
      const dynamicCategories = [...categoryNamesSet].map((name) => ({ _id: name, name }));

      const dynamicStatuses = [
        ...new Set(
          allSchoolTickets
            .map((t) => String(t.data?.status || t.status || "").trim())
            .filter(Boolean)
        ),
      ].sort();

      const usersSet = new Set([
        ...staffRecords
          .map((s) => String(s.data?.name || `${s.data?.firstName || ""} ${s.data?.lastName || ""}`).trim())
          .filter(Boolean),
        ...teachers.map((t) => String(t.name || "").trim()).filter(Boolean),
        ...allSchoolTickets.map((t) => String(t.data?.raisedBy || "").trim()).filter(Boolean),
        ...allSchoolTickets.flatMap((t) =>
          Array.isArray(t.data?.escalationHeads)
            ? t.data.escalationHeads.map((h) => String(h || "").trim()).filter(Boolean)
            : []
        ),
      ]);
      const users = [...usersSet].sort((a, b) => a.localeCompare(b));

      rows = sortByRollAsc(rows);

      return res.json({
        success: true,
        data: {
          rows,
          options: {
            classes: classes.map((c) => ({
              _id: c._id,
              class_text: c.class_text,
              class_num: c.class_num,
            })),
            sections: dynamicSections,
            categories: dynamicCategories,
            statuses: dynamicStatuses,
            users,
          },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to generate conduct report",
        error: error.message,
      });
    }
  },

  getClassRoster: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { classId = "", section = "", fromDate = "", toDate = "" } = req.query;

      const [classes, sections] = await Promise.all([
        ClassModel.find({ school }).sort({ class_num: 1, class_text: 1 }).lean(),
        SectionModel.find({ school, active: true }).sort({ position: 1, name: 1 }).lean(),
      ]);

      if (!classId || !section) {
        return res.json({
          success: true,
          data: {
            rows: [],
            summary: null,
            options: {
              classes: classes.map((c) => ({
                _id: c._id,
                class_text: c.class_text,
                class_num: c.class_num,
              })),
              sections: sections.map((s) => ({ _id: s._id, name: s.name })),
            },
          },
        });
      }

      const logFilter = { school, resource: "quick-log" };
      if (fromDate || toDate) {
        logFilter.createdAt = {};
        if (fromDate) logFilter.createdAt.$gte = new Date(fromDate);
        if (toDate) {
          const end = new Date(toDate);
          end.setHours(23, 59, 59, 999);
          logFilter.createdAt.$lte = end;
        }
      }

      const [students, logs] = await Promise.all([
        StudentAdmission.find({
          school,
          class: classId,
          section,
          studentStatus: { $ne: "INACTIVE" },
        })
          .select("firstName lastName class section rollNumber admissionNo")
          .populate("class", "class_text class_num")
          .lean(),
        BehaviourResource.find(logFilter).lean(),
      ]);

      // Sort numerically by rollNumber (missing roll numbers at bottom)
      const sortedRosterStudents = sortByRollAsc(students);

      const rows = aggregateStudentBehaviour(sortedRosterStudents, logs, []).map((s, idx) => ({
        _id: s._id,
        serial: s.rollNumber && s.rollNumber !== "-" ? s.rollNumber : idx + 1,
        name: s.name,
        positive: s.positive,
        negative: s.negative,
        net: s.netScore,
        entries: s.entries,
      }));

      const studentsCount = rows.length;
      const totalEntries = rows.reduce((acc, r) => acc + r.entries, 0);
      const bestScore = rows.length ? Math.max(...rows.map((r) => r.net)) : 0;
      const avgNet = rows.length
        ? (rows.reduce((acc, r) => acc + r.net, 0) / rows.length).toFixed(1)
        : "0.0";

      return res.json({
        success: true,
        data: {
          rows,
          summary: {
            studentsCount,
            totalEntries,
            bestScore,
            avgNet,
          },
          options: {
            classes: classes.map((c) => ({
              _id: c._id,
              class_text: c.class_text,
              class_num: c.class_num,
            })),
            sections: sections.map((s) => ({ _id: s._id, name: s.name })),
          },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load class roster",
        error: error.message,
      });
    }
  },

  getCategoriesList: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { type = "All" } = req.query;

      let records = await BehaviourResource.find({ school, resource: "categories" })
        .sort({ createdAt: -1 })
        .lean();

      if (type === "Positive" || type === "Negative") {
        records = records.filter(
          (r) => String(r.data?.type || "Positive").toLowerCase() === type.toLowerCase()
        );
      }

      return res.json({ success: true, data: records });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load behaviour categories",
        error: error.message,
      });
    }
  },

  createCategory: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const {
        group = "",
        tag = "",
        type = "Positive",
        score = 1,
        description = "",
        active = true,
      } = req.body || {};

      const cleanGroup = String(group).trim();
      const cleanTag = String(tag).trim();
      if (!cleanGroup) {
        return res.status(400).json({ success: false, message: "Group / Name is required" });
      }
      if (!cleanTag) {
        return res.status(400).json({ success: false, message: "Tag is required" });
      }

      const normalizedType = String(type).toLowerCase() === "negative" ? "Negative" : "Positive";
      const absScore = Math.abs(Number(score) || 1);
      const signedScore = normalizedType === "Negative" ? -absScore : absScore;
      const isActive = Boolean(active);

      const record = await BehaviourResource.create({
        school,
        resource: "categories",
        data: {
          group: cleanGroup,
          name: cleanTag,
          tag: cleanTag,
          type: normalizedType,
          score: signedScore,
          points: signedScore,
          description: String(description || "").trim(),
          active: isActive,
        },
        status: isActive ? "Active" : "Inactive",
        createdBy: req.user?.id || req.user?._id || null,
      });

      return res.status(201).json({
        success: true,
        data: record,
        message: "Behaviour category created successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to create behaviour category",
        error: error.message,
      });
    }
  },

  updateCategory: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { id } = req.params;
      const existing = await BehaviourResource.findOne({
        _id: id,
        school,
        resource: "categories",
      }).lean();

      if (!existing) {
        return res.status(404).json({ success: false, message: "Category not found" });
      }

      const prev = existing.data || {};
      const cleanGroup = String(req.body.group ?? prev.group ?? "").trim();
      const cleanTag = String(req.body.tag ?? prev.tag ?? prev.name ?? "").trim();
      if (!cleanGroup) {
        return res.status(400).json({ success: false, message: "Group / Name is required" });
      }
      if (!cleanTag) {
        return res.status(400).json({ success: false, message: "Tag is required" });
      }

      const rawType = req.body.type ?? prev.type ?? "Positive";
      const normalizedType = String(rawType).toLowerCase() === "negative" ? "Negative" : "Positive";
      const absScore = Math.abs(Number(req.body.score ?? prev.score ?? 1) || 1);
      const signedScore = normalizedType === "Negative" ? -absScore : absScore;
      const isActive =
        req.body.active !== undefined ? Boolean(req.body.active) : prev.active !== false;

      const updated = await BehaviourResource.findOneAndUpdate(
        { _id: id, school, resource: "categories" },
        {
          status: isActive ? "Active" : "Inactive",
          data: {
            group: cleanGroup,
            name: cleanTag,
            tag: cleanTag,
            type: normalizedType,
            score: signedScore,
            points: signedScore,
            description: String(req.body.description ?? prev.description ?? "").trim(),
            active: isActive,
          },
        },
        { new: true }
      );

      return res.json({
        success: true,
        data: updated,
        message: "Behaviour category updated successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to update behaviour category",
        error: error.message,
      });
    }
  },

  getEscalationLevelsList: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const [levels, staffRecords] = await Promise.all([
        BehaviourResource.find({ school, resource: "escalation-levels" })
          .sort({ "data.levelNumber": 1, createdAt: 1 })
          .lean(),
        HumanResource.find({ school, resource: "add-staff" }).lean(),
      ]);

      const reviewers = staffRecords
        .map((s) => {
          const d = s.data || {};
          const name = String(
            d.name || `${d.firstName || ""} ${d.lastName || ""}`.trim() || d.staffName || ""
          )
            .trim()
            .toUpperCase();
          if (!name) return null;
          const role = String(d.designation || d.role || d.department || "TEACHER")
            .trim()
            .toUpperCase();
          return {
            _id: s._id,
            name,
            role,
            display: `${name} (${role})`,
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.name.localeCompare(b.name));

      return res.json({
        success: true,
        data: {
          levels,
          reviewers,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load escalation levels",
        error: error.message,
      });
    }
  },

  createEscalationLevel: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { levelNumber = 1, label = "", reviewers = [], status = "Active" } = req.body || {};
      const parsedLevel = Number(levelNumber);

      if (!Number.isFinite(parsedLevel) || parsedLevel < 1) {
        return res.status(400).json({
          success: false,
          message: "Level number must be 1 or greater",
        });
      }
      if (!Array.isArray(reviewers) || reviewers.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Please pick at least one reviewer",
        });
      }

      const cleanStatus = status === "Inactive" ? "Inactive" : "Active";
      const cleanLabel = String(label || "").trim();

      const record = await BehaviourResource.create({
        school,
        resource: "escalation-levels",
        data: {
          levelNumber: Math.floor(parsedLevel),
          level: cleanLabel || `Level ${Math.floor(parsedLevel)}`,
          label: cleanLabel,
          reviewers,
          status: cleanStatus,
        },
        status: cleanStatus,
        createdBy: req.user?.id || req.user?._id || null,
      });

      return res.status(201).json({
        success: true,
        data: record,
        message: "Escalation level created successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to create escalation level",
        error: error.message,
      });
    }
  },

  updateEscalationLevel: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { id } = req.params;
      const existing = await BehaviourResource.findOne({
        _id: id,
        school,
        resource: "escalation-levels",
      }).lean();

      if (!existing) {
        return res.status(404).json({ success: false, message: "Escalation level not found" });
      }

      const prev = existing.data || {};
      const parsedLevel = Number(req.body.levelNumber ?? prev.levelNumber ?? 1);
      if (!Number.isFinite(parsedLevel) || parsedLevel < 1) {
        return res.status(400).json({
          success: false,
          message: "Level number must be 1 or greater",
        });
      }
      const nextReviewers = Array.isArray(req.body.reviewers)
        ? req.body.reviewers
        : prev.reviewers || [];
      if (!nextReviewers.length) {
        return res.status(400).json({
          success: false,
          message: "Please pick at least one reviewer",
        });
      }

      const cleanStatus =
        (req.body.status ?? prev.status ?? existing.status) === "Inactive"
          ? "Inactive"
          : "Active";
      const cleanLabel = String(req.body.label ?? prev.label ?? "").trim();

      const updated = await BehaviourResource.findOneAndUpdate(
        { _id: id, school, resource: "escalation-levels" },
        {
          status: cleanStatus,
          data: {
            levelNumber: Math.floor(parsedLevel),
            level: cleanLabel || `Level ${Math.floor(parsedLevel)}`,
            label: cleanLabel,
            reviewers: nextReviewers,
            status: cleanStatus,
          },
        },
        { new: true }
      );

      return res.json({
        success: true,
        data: updated,
        message: "Escalation level updated successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to update escalation level",
        error: error.message,
      });
    }
  },

  getMyEscalationsList: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { status = "Open", level = "All levels" } = req.query;

      const [tickets, categories] = await Promise.all([
        BehaviourResource.find({
          school,
          resource: { $in: ["escalation-tickets", "my-escalations"] },
        })
          .sort({ createdAt: -1 })
          .lean(),
        BehaviourResource.find({ school, resource: "categories" }).lean(),
      ]);

      const categoryScoreMap = new Map();
      categories.forEach((c) => {
        const d = c.data || {};
        const key = String(d.tag || d.name || "").trim().toLowerCase();
        if (key) categoryScoreMap.set(key, d.score ?? d.points ?? 0);
      });

      const userRole = String(req.user?.role || "").toUpperCase();
      const userName = String(req.user?.name || req.user?.username || "").trim().toLowerCase();

      let rows = tickets
        .filter((t) => {
          if (userRole === "SCHOOL" || userRole === "VICEADMIN" || userRole === "VICE_ADMIN" || !userName) {
            return true;
          }
          const heads = Array.isArray(t.data?.escalationHeads) ? t.data.escalationHeads : [];
          if (!heads.length) return true;
          return heads.some((h) => String(h).toLowerCase().includes(userName));
        })
        .map((t) => {
          const d = t.data || {};
          const catName = d.category || "-";
          const resolvedScore =
            d.score ??
            d.points ??
            categoryScoreMap.get(String(catName).trim().toLowerCase()) ??
            0;
          return {
            _id: t._id,
            resource: t.resource,
            ticketNo: d.ticketNo || "-",
            studentName: d.studentName || "-",
            className: `${d.className || "-"} ${d.section || ""}`.trim(),
            category: catName,
            score: resolvedScore,
            level: d.level || "Level 1",
            status: d.status || t.status || "Open",
            raisedBy: d.raisedBy || "Staff",
            message: d.message || "",
            escalationHeads: d.escalationHeads || [],
          };
        });

      if (status === "Open") {
        rows = rows.filter((r) => String(r.status).toLowerCase() !== "closed");
      } else if (status === "Closed") {
        rows = rows.filter((r) => String(r.status).toLowerCase() === "closed");
      }

      if (level && level !== "All levels") {
        rows = rows.filter(
          (r) => String(r.level).toLowerCase() === String(level).toLowerCase()
        );
      }

      return res.json({ success: true, data: rows });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load assigned escalations",
        error: error.message,
      });
    }
  },

  getStaffStudentList: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { staffId = "", context = "" } = req.query;

      const [records, staffRecords] = await Promise.all([
        BehaviourResource.find({ school, resource: "staff-student" })
          .sort({ createdAt: -1 })
          .lean(),
        HumanResource.find({ school, resource: "add-staff" }).lean(),
      ]);

      const staffList = staffRecords
        .map((s) => {
          const d = s.data || {};
          const name = String(
            d.name || `${d.firstName || ""} ${d.lastName || ""}`.trim() || d.staffName || ""
          ).trim();
          if (!name) return null;
          return {
            _id: s._id,
            name,
            role: d.designation || d.role || d.department || "Staff",
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.name.localeCompare(b.name));

      let filtered = records;
      if (staffId) {
        filtered = filtered.filter((r) => String(r.data?.staffId || "") === String(staffId));
      }
      if (context) {
        filtered = filtered.filter((r) => r.data?.context === context);
      }

      return res.json({
        success: true,
        data: {
          assignments: filtered,
          staffList,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load staff-student assignments",
        error: error.message,
      });
    }
  },

  searchStaffStudentCandidates: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const q = String(req.query.q || "").trim();
      if (q.length < 2) {
        return res.json({ success: true, data: [] });
      }

      const students = await StudentAdmission.find({
        school,
        studentStatus: { $ne: "INACTIVE" },
        $or: [
          { firstName: { $regex: q, $options: "i" } },
          { lastName: { $regex: q, $options: "i" } },
          { admissionNo: { $regex: q, $options: "i" } },
          { rollNumber: { $regex: q, $options: "i" } },
        ],
      })
        .select("firstName lastName admissionNo rollNumber class section")
        .populate("class", "class_text")
        .lean();

      return res.json({
        success: true,
        data: sortByRollAsc(students).slice(0, 30).map((s) => ({
          _id: s._id,
          name: `${s.firstName || ""} ${s.lastName || ""}`.trim(),
          admissionNo: s.admissionNo || "-",
          rollNumber: s.rollNumber || "",
          className: s.class?.class_text || "-",
          section: s.section || "-",
        })),
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to search students",
        error: error.message,
      });
    }
  },

  assignStudentsToStaff: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const {
        staffId = "",
        staffName = "",
        studentIds = [],
        context = "Dorm Parent / Hostel Warden",
        session = "",
        note = "",
      } = req.body || {};

      if (!staffId || !staffName) {
        return res.status(400).json({ success: false, message: "Staff Member is required" });
      }
      if (!Array.isArray(studentIds) || studentIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Please select at least one student",
        });
      }

      const students = await StudentAdmission.find({
        _id: { $in: studentIds },
        school,
      })
        .select("firstName lastName admissionNo class section")
        .populate("class", "class_text")
        .lean();

      if (!students.length) {
        return res.status(404).json({ success: false, message: "Selected students not found" });
      }

      const docsToCreate = students.map((stu) => ({
        school,
        resource: "staff-student",
        data: {
          staffId,
          staffName,
          studentId: stu._id,
          studentName: `${stu.firstName || ""} ${stu.lastName || ""}`.trim(),
          admissionNo: stu.admissionNo || "-",
          className: stu.class?.class_text || "-",
          section: stu.section || "-",
          context,
          session: String(session || "").trim(),
          note: String(note || "").trim(),
          status: "Active",
        },
        status: "Active",
        createdBy: req.user?.id || req.user?._id || null,
      }));

      const created = await BehaviourResource.insertMany(docsToCreate);

      return res.status(201).json({
        success: true,
        data: created,
        message: `Assigned ${created.length} student(s) successfully`,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to assign students to staff",
        error: error.message,
      });
    }
  },
};
