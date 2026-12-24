/**
 * Exam → Bulk Attendance Update
 *
 * One attendance sheet per class + section + session + term. Each sheet stores
 * total working days and present days for every student. Report cards use these
 * numbers as the authoritative exam attendance (falling back to daily attendance).
 *
 * Working-days templates (ExamWorkingDays) give a default "total working days"
 * for a session + term, optionally scoped to specific classes.
 */
const mongoose = require("mongoose");
const { BulkAttendanceUpdate, ExamWorkingDays, ExamTerm } = require("../model/exam/exam.models");
const Class = require("../model/class.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Attendance = require("../model/attendance.model");
const Event = require("../model/event.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const { getAcademicSession } = require("../utils/academicSession");

const ADMIN_ROLES = ["SCHOOL", "VICE_ADMIN"];
const MAX_DAYS = 366;
const MAX_ROWS = 3000;
const DEFAULT_THRESHOLD = 75;

const schoolId = (req) => req.user?.schoolId || req.user?.school;
const isAdmin = (req) => ADMIN_ROLES.includes(req.user?.role);
const isObjectId = (v) => Boolean(v) && mongoose.Types.ObjectId.isValid(String(v));
const str = (v) => String(v ?? "").trim();

const handleError = (res, error, fallback) => {
  if (error?.name === "ValidationError") {
    return res.status(400).json({ success: false, message: Object.values(error.errors).map((e) => e.message).join(", ") });
  }
  if (error?.name === "CastError") return res.status(400).json({ success: false, message: `Invalid value for ${error.path}` });
  return res.status(500).json({ success: false, message: fallback, error: error?.message });
};

/** Parses a day count; returns null for blank, NaN for invalid. Allows half days (0.5). */
const parseDays = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return Number.NaN;
  return Math.round(n * 2) / 2;
};
const percentOf = (present, total) => (total > 0 ? Math.round((present / total) * 1000) / 10 : 0);

const rollKey = (roll) => {
  const m = String(roll ?? "").match(/\d+/);
  return m ? Number.parseFloat(m[0]) : Number.MAX_SAFE_INTEGER;
};
const sortByRoll = (list) => [...list].sort((a, b) => {
  const d = rollKey(a.rollNumber) - rollKey(b.rollNumber);
  if (d) return d;
  const r = String(a.rollNumber || "").localeCompare(String(b.rollNumber || ""), undefined, { numeric: true });
  if (r) return r;
  return String(a.studentName || "").localeCompare(String(b.studentName || ""));
});

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dayKey = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

async function resolveSession(school, session) {
  if (str(session)) return str(session);
  const docs = await MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
    .sort({ createdAt: -1 }).select("name data").lean();
  const cur = docs.find((d) => d.data?.isCurrentSession) || docs[0];
  return cur?.name || cur?.data?.sessionName || cur?.data?.name || getAcademicSession();
}

async function resolveClass(school, { classId, className }) {
  if (isObjectId(classId)) {
    const cls = await Class.findOne({ _id: classId, school }).select("_id class_text").lean();
    if (cls) return cls;
  }
  if (str(className)) return Class.findOne({ school, class_text: str(className) }).select("_id class_text").lean();
  return null;
}

async function findTermDoc(school, term, session) {
  if (!str(term)) return null;
  return (await ExamTerm.findOne({ school, name: str(term), session }).select("name startDate endDate").lean())
    || ExamTerm.findOne({ school, name: str(term) }).sort({ createdAt: -1 }).select("name startDate endDate").lean();
}

/** Most specific template: class-scoped first, then an "all classes" template. */
async function findTemplate(school, { session, term, className }) {
  const list = await ExamWorkingDays.find({ school, session, term, status: { $ne: "Inactive" } }).sort({ updatedAt: -1 }).lean();
  return list.find((t) => (t.classNames || []).includes(className)) || list.find((t) => !(t.classNames || []).length) || null;
}

/** Counts working days between two dates, skipping Sundays and/or holiday events. */
async function countWorkingDays(school, { startDate, endDate, excludeSundays = true, excludeHolidays = true }) {
  const start = startOfDay(startDate);
  const end = startOfDay(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw Object.assign(new Error("Valid start and end dates are required"), { status: 400 });
  if (end < start) throw Object.assign(new Error("End date must be on or after the start date"), { status: 400 });
  if ((end - start) / 86400000 > 400) throw Object.assign(new Error("Date range cannot exceed 400 days"), { status: 400 });

  const holidayMap = new Map();
  if (excludeHolidays) {
    const events = await Event.find({
      school, category: "holiday", date: { $lte: end },
      $or: [{ endDate: { $gte: start } }, { endDate: null, date: { $gte: start } }, { endDate: { $exists: false }, date: { $gte: start } }],
    }).select("title name date endDate").lean();
    events.forEach((ev) => {
      const from = startOfDay(ev.date);
      const to = ev.endDate ? startOfDay(ev.endDate) : from;
      for (let cur = new Date(from); cur <= to; cur.setDate(cur.getDate() + 1)) {
        if (cur >= start && cur <= end) holidayMap.set(dayKey(cur), ev.title || ev.name || "Holiday");
      }
    });
  }

  let totalDays = 0; let sundays = 0; let holidays = 0; let workingDays = 0;
  const holidayList = [];
  for (let cur = new Date(start); cur <= end; cur.setDate(cur.getDate() + 1)) {
    totalDays += 1;
    const isSunday = cur.getDay() === 0;
    if (excludeSundays && isSunday) { sundays += 1; continue; }
    const key = dayKey(cur);
    if (holidayMap.has(key)) { holidays += 1; holidayList.push({ date: key, title: holidayMap.get(key) }); continue; }
    workingDays += 1;
  }
  return { totalDays, sundays, holidays, workingDays, holidayList };
}

const sheetSummary = (doc) => ({
  _id: doc._id,
  className: doc.className,
  classId: doc.classId,
  section: doc.section || "",
  session: doc.session,
  term: doc.term || "",
  examName: doc.examName || "",
  totalWorkingDays: doc.totalWorkingDays || 0,
  stats: doc.stats || {},
  locked: Boolean(doc.locked),
  lockedAt: doc.lockedAt,
  updatedAt: doc.updatedAt,
  createdAt: doc.createdAt,
});

module.exports = {
  // GET /exam/bulk-attendance/sheet?classId&section&session&term
  sheet: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId, className, section = "", term = "" } = req.query || {};
      if (!str(term)) return res.status(400).json({ success: false, message: "Term is required" });
      const cls = await resolveClass(school, { classId, className });
      if (!cls) return res.status(404).json({ success: false, message: "Class not found" });
      const session = await resolveSession(school, req.query.session);
      const sec = str(section);

      const studentFilter = { school, class: cls._id, isDisabled: { $ne: true } };
      if (sec) studentFilter.section = sec;

      const [studentDocs, saved, template, termDoc] = await Promise.all([
        StudentAdmission.find(studentFilter).select("_id firstName lastName admissionNo rollNumber section studentUser status").limit(MAX_ROWS).lean(),
        BulkAttendanceUpdate.findOne({ school, className: cls.class_text, section: sec, session, term: str(term) }).lean(),
        findTemplate(school, { session, term: str(term), className: cls.class_text }),
        findTermDoc(school, term, session),
      ]);

      // daily attendance inside the term window (suggestion source for "Fill from daily attendance")
      const dailyByUser = {};
      const userIds = studentDocs.map((s) => s.studentUser).filter(Boolean);
      if (userIds.length) {
        const match = { school, student: { $in: userIds }, class: cls._id };
        if (termDoc?.startDate || termDoc?.endDate) {
          match.date = {};
          if (termDoc.startDate) match.date.$gte = startOfDay(termDoc.startDate);
          if (termDoc.endDate) { const e = startOfDay(termDoc.endDate); e.setHours(23, 59, 59, 999); match.date.$lte = e; }
        }
        const agg = await Attendance.aggregate([
          { $match: match },
          { $group: { _id: "$student", present: { $sum: { $cond: [{ $eq: ["$status", "Present"] }, 1, 0] } }, total: { $sum: 1 } } },
        ]);
        agg.forEach((a) => { dailyByUser[String(a._id)] = { present: a.present, total: a.total }; });
      }

      const savedById = new Map((saved?.students || []).filter((r) => r.studentId).map((r) => [String(r.studentId), r]));
      const savedByAdm = new Map((saved?.students || []).filter((r) => r.admissionNo).map((r) => [String(r.admissionNo), r]));

      const rows = sortByRoll(studentDocs.map((s) => {
        const prev = savedById.get(String(s._id)) || (s.admissionNo ? savedByAdm.get(String(s.admissionNo)) : null);
        return {
          studentId: String(s._id),
          studentName: `${s.firstName || ""} ${s.lastName || ""}`.trim(),
          admissionNo: s.admissionNo || "",
          rollNumber: s.rollNumber || "",
          section: s.section || "",
          inactive: s.status === "Inactive",
          saved: Boolean(prev),
          workingDays: prev ? prev.workingDays : null,
          presentDays: prev ? prev.presentDays : null,
          remark: prev?.remark || "",
          daily: s.studentUser ? (dailyByUser[String(s.studentUser)] || null) : null,
        };
      }));

      const currentIds = new Set(rows.map((r) => r.studentId));
      const orphaned = (saved?.students || []).filter((r) => !r.studentId || !currentIds.has(String(r.studentId))).length;

      res.json({
        success: true,
        data: {
          meta: {
            classId: String(cls._id), className: cls.class_text, section: sec, session, term: str(term),
            termStart: termDoc?.startDate || null, termEnd: termDoc?.endDate || null,
          },
          template: template ? { _id: template._id, name: template.name, workingDays: template.workingDays, classNames: template.classNames || [] } : null,
          record: saved ? { ...sheetSummary(saved), orphaned } : null,
          rows,
        },
      });
    } catch (error) { handleError(res, error, "Unable to load attendance sheet"); }
  },

  // POST /exam/bulk-attendance/save
  save: async (req, res) => {
    try {
      const school = schoolId(req);
      const body = req.body || {};
      const term = str(body.term);
      if (!term) return res.status(400).json({ success: false, message: "Term is required" });
      const cls = await resolveClass(school, body);
      if (!cls) return res.status(404).json({ success: false, message: "Class not found" });
      const session = await resolveSession(school, body.session);
      const section = str(body.section);
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (!rows.length) return res.status(400).json({ success: false, message: "No student rows to save" });
      if (rows.length > MAX_ROWS) return res.status(413).json({ success: false, message: `A sheet cannot exceed ${MAX_ROWS} students` });

      const totalWorkingDays = parseDays(body.totalWorkingDays);
      if (totalWorkingDays !== null && (Number.isNaN(totalWorkingDays) || totalWorkingDays < 0 || totalWorkingDays > MAX_DAYS)) {
        return res.status(400).json({ success: false, message: `Total working days must be between 0 and ${MAX_DAYS}` });
      }
      const threshold = Math.min(100, Math.max(0, Number(body.threshold) || DEFAULT_THRESHOLD));

      const key = { school, className: cls.class_text, section, session, term };
      const existing = await BulkAttendanceUpdate.findOne(key).select("_id locked").lean();
      if (existing?.locked) {
        return res.status(423).json({ success: false, message: "This attendance sheet is locked. Unlock it before making changes." });
      }

      // authoritative student details from admissions (also guards against foreign ids)
      const ids = rows.map((r) => r.studentId).filter(isObjectId);
      const students = await StudentAdmission.find({ school, _id: { $in: ids } }).select("_id firstName lastName admissionNo rollNumber class").lean();
      const studentMap = new Map(students.map((s) => [String(s._id), s]));

      const errors = [];
      const clean = [];
      const seen = new Set();
      rows.forEach((row, index) => {
        const sid = String(row.studentId || "");
        const st = studentMap.get(sid);
        const label = st ? `${st.firstName || ""} ${st.lastName || ""}`.trim() : (str(row.studentName) || `Row ${index + 1}`);
        if (!st) { errors.push({ studentId: sid, studentName: label, message: "Student not found in this school" }); return; }
        if (seen.has(sid)) return;
        seen.add(sid);

        const present = parseDays(row.presentDays);
        let working = parseDays(row.workingDays);
        if (working === null) working = totalWorkingDays;
        if (present === null) return; // not filled yet → skipped (not an error)
        if (Number.isNaN(present) || present < 0) { errors.push({ studentId: sid, studentName: label, message: "Present days must be a positive number" }); return; }
        if (working === null || Number.isNaN(working) || working < 0 || working > MAX_DAYS) {
          errors.push({ studentId: sid, studentName: label, message: `Working days must be between 0 and ${MAX_DAYS}` }); return;
        }
        if (present > working) { errors.push({ studentId: sid, studentName: label, message: `Present days (${present}) exceed working days (${working})` }); return; }

        clean.push({
          studentId: st._id,
          studentName: `${st.firstName || ""} ${st.lastName || ""}`.trim(),
          admissionNo: st.admissionNo || "",
          rollNumber: st.rollNumber || "",
          workingDays: working,
          presentDays: present,
          absentDays: Math.round((working - present) * 2) / 2,
          percentage: percentOf(present, working),
          remark: str(row.remark).slice(0, 200),
        });
      });

      if (errors.length) {
        return res.status(422).json({ success: false, message: `${errors.length} row(s) have invalid attendance`, errors: errors.slice(0, 100) });
      }
      if (!clean.length) return res.status(400).json({ success: false, message: "Enter present days for at least one student" });

      const avg = clean.reduce((s, r) => s + r.percentage, 0) / clean.length;
      const stats = {
        students: rows.length,
        filled: clean.length,
        avgPercentage: Math.round(avg * 10) / 10,
        shortage: clean.filter((r) => r.percentage < threshold).length,
        threshold,
      };

      const lock = Boolean(body.lock) && isAdmin(req);
      const update = {
        $set: {
          classId: cls._id,
          examName: str(body.examName),
          totalWorkingDays: totalWorkingDays ?? 0,
          students: sortByRoll(clean),
          stats,
          updatedBy: req.user?.id || null,
          date: new Date(),
          status: "Active",
          ...(lock ? { locked: true, lockedAt: new Date(), lockedBy: req.user?.id || null } : {}),
        },
        $setOnInsert: { createdBy: req.user?.id || null },
      };
      const doc = await BulkAttendanceUpdate.findOneAndUpdate(key, update, { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }).lean();

      res.json({
        success: true,
        data: sheetSummary(doc),
        message: `Attendance saved for ${clean.length} student(s)${rows.length - clean.length ? ` · ${rows.length - clean.length} left blank` : ""}${lock ? " · sheet locked" : ""}`,
      });
    } catch (error) { handleError(res, error, "Unable to save attendance"); }
  },

  // GET /exam/bulk-attendance/records?session&term&className
  records: async (req, res) => {
    try {
      const school = schoolId(req);
      const { session, term, className, section } = req.query || {};
      const filter = { school };
      if (str(session)) filter.session = str(session);
      if (str(term)) filter.term = str(term);
      if (str(className)) filter.className = str(className);
      if (str(section)) filter.section = str(section);
      const docs = await BulkAttendanceUpdate.find(filter).select("-students").sort({ updatedAt: -1 }).limit(1000).lean();
      res.json({ success: true, data: docs.map(sheetSummary) });
    } catch (error) { handleError(res, error, "Unable to load attendance records"); }
  },

  // PATCH /exam/bulk-attendance/:id/lock { locked }
  lock: async (req, res) => {
    try {
      if (!isAdmin(req)) return res.status(403).json({ success: false, message: "Only school administrators can lock or unlock attendance" });
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid record id" });
      const locked = Boolean(req.body?.locked);
      const doc = await BulkAttendanceUpdate.findOneAndUpdate(
        { _id: req.params.id, school: schoolId(req) },
        { $set: { locked, lockedAt: locked ? new Date() : null, lockedBy: locked ? (req.user?.id || null) : null } },
        { new: true },
      ).select("-students").lean();
      if (!doc) return res.status(404).json({ success: false, message: "Attendance record not found" });
      res.json({ success: true, data: sheetSummary(doc), message: locked ? "Attendance sheet locked" : "Attendance sheet unlocked" });
    } catch (error) { handleError(res, error, "Unable to update lock"); }
  },

  // DELETE /exam/bulk-attendance/:id
  remove: async (req, res) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid record id" });
      const doc = await BulkAttendanceUpdate.findOne({ _id: req.params.id, school: schoolId(req) }).select("_id locked").lean();
      if (!doc) return res.status(404).json({ success: false, message: "Attendance record not found" });
      if (doc.locked) return res.status(423).json({ success: false, message: "Unlock the sheet before deleting it" });
      await BulkAttendanceUpdate.deleteOne({ _id: doc._id });
      res.json({ success: true, data: doc._id, message: "Attendance sheet deleted" });
    } catch (error) { handleError(res, error, "Unable to delete attendance record"); }
  },

  // POST /exam/working-days/calculate { startDate, endDate, term, session, excludeSundays, excludeHolidays }
  calculateWorkingDays: async (req, res) => {
    try {
      const school = schoolId(req);
      const body = req.body || {};
      let { startDate, endDate } = body;
      if ((!startDate || !endDate) && str(body.term)) {
        const session = await resolveSession(school, body.session);
        const termDoc = await findTermDoc(school, body.term, session);
        startDate = startDate || termDoc?.startDate;
        endDate = endDate || termDoc?.endDate;
      }
      if (!startDate || !endDate) return res.status(400).json({ success: false, message: "Start and end dates are required (or set dates on the term)" });
      const result = await countWorkingDays(school, {
        startDate, endDate,
        excludeSundays: body.excludeSundays !== false,
        excludeHolidays: body.excludeHolidays !== false,
      });
      res.json({ success: true, data: { ...result, startDate: dayKey(startDate), endDate: dayKey(endDate) } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, message: error.message });
      handleError(res, error, "Unable to calculate working days");
    }
  },

  // POST /exam/working-days  |  PUT /exam/working-days/:id
  saveTemplate: async (req, res) => {
    try {
      const school = schoolId(req);
      const body = req.body || {};
      const id = req.params.id;
      const session = str(body.session);
      const term = str(body.term);
      const workingDays = parseDays(body.workingDays);
      if (!session || !term) return res.status(400).json({ success: false, message: "Session and term are required" });
      if (workingDays === null || Number.isNaN(workingDays) || workingDays < 0 || workingDays > MAX_DAYS) {
        return res.status(400).json({ success: false, message: `Working days must be between 0 and ${MAX_DAYS}` });
      }
      const classNames = [...new Set((Array.isArray(body.classNames) ? body.classNames : []).map(str).filter(Boolean))];
      if (body.startDate && body.endDate && new Date(body.endDate) < new Date(body.startDate)) {
        return res.status(400).json({ success: false, message: "End date must be on or after the start date" });
      }

      // prevent conflicting templates for the same class + term
      const siblings = await ExamWorkingDays.find({ school, session, term, ...(id && isObjectId(id) ? { _id: { $ne: id } } : {}) }).select("classNames name").lean();
      const clash = siblings.find((t) => {
        const other = t.classNames || [];
        if (!classNames.length && !other.length) return true;
        return classNames.some((c) => other.includes(c));
      });
      if (clash) {
        const which = clash.classNames?.length ? clash.classNames.filter((c) => !classNames.length || classNames.includes(c)).join(", ") : "all classes";
        return res.status(409).json({ success: false, message: `A working-days template already exists for ${term} (${session}) — ${which}` });
      }

      const data = {
        name: str(body.name) || `${term} ${session}`,
        session, term, classNames, workingDays,
        startDate: body.startDate || null,
        endDate: body.endDate || null,
        excludeSundays: body.excludeSundays !== false,
        excludeHolidays: body.excludeHolidays !== false,
        remarks: str(body.remarks),
        status: body.status === "Inactive" ? "Inactive" : "Active",
      };
      let doc;
      if (id) {
        if (!isObjectId(id)) return res.status(400).json({ success: false, message: "Invalid template id" });
        doc = await ExamWorkingDays.findOneAndUpdate({ _id: id, school }, { $set: data }, { new: true, runValidators: true }).lean();
        if (!doc) return res.status(404).json({ success: false, message: "Template not found" });
      } else {
        doc = (await ExamWorkingDays.create({ ...data, school, createdBy: req.user?.id || null })).toObject();
      }
      res.status(id ? 200 : 201).json({ success: true, data: doc, message: id ? "Template updated" : "Template created" });
    } catch (error) { handleError(res, error, "Unable to save working-days template"); }
  },
};
