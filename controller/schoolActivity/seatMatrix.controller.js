const ActivitySeatMatrix = require("../../model/schoolActivity/seatMatrix.model");
const Class = require("../../model/class.model");
const Section = require("../../model/section.model");
const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
const { getAcademicSession } = require("../../utils/academicSession");
const { toId } = require("../../utils/schoolActivityHelpers");

const computeAvailable = (totalSeats, filled) =>
  Math.max((Number(totalSeats) || 0) - (Number(filled) || 0), 0);

module.exports = {
  getAll: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const currentSession = getAcademicSession();
      const session = (req.query.session || currentSession).trim();

      const [savedDocs, classDocs, sectionDocs, studentAgg, distinctSessions] = await Promise.all([
        ActivitySeatMatrix.find({ school: schoolId, session }).lean(),
        Class.find({ school: schoolId }).sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school: schoolId, active: { $ne: false } }).sort({ name: 1 }).lean(),
        StudentAdmission.aggregate([
          { $match: { school: schoolId, status: { $ne: "Inactive" } } },
          { $group: { _id: { classId: "$class", section: "$section" }, count: { $sum: 1 } } },
        ]),
        ActivitySeatMatrix.distinct("session", { school: schoolId, session: { $nin: ["", null] } }),
      ]);

      const classMap = {};
      classDocs.forEach((c) => { classMap[String(c._id)] = c.class_text; });

      const filledMap = {};
      studentAgg.forEach((item) => {
        const cName = classMap[String(item._id.classId)] || "";
        const sec = String(item._id.section || "").trim();
        if (cName && sec) {
          filledMap[`${cName}__${sec}`] = (filledMap[`${cName}__${sec}`] || 0) + item.count;
        }
      });

      const savedMap = {};
      savedDocs.forEach((d) => {
        savedMap[`${d.className}__${d.section}`] = d;
      });

      const sectionNames = sectionDocs.map((s) => s.name).filter(Boolean);
      const sectionsToUse = sectionNames.length ? sectionNames : ["A"];

      const rows = [];
      classDocs.forEach((c) => {
        sectionsToUse.forEach((sec) => {
          const key = `${c.class_text}__${sec}`;
          const saved = savedMap[key];
          const filled = filledMap[key] ?? saved?.filled ?? 0;
          const totalSeats = saved?.totalSeats ?? 0;
          rows.push({
            _id: saved?._id || key,
            session,
            className: c.class_text,
            section: sec,
            totalSeats,
            filled,
            available: totalSeats - filled,
          });
        });
      });

      // Include any saved rows whose class/section isn't in current Class/Section docs
      savedDocs.forEach((d) => {
        const key = `${d.className}__${d.section}`;
        if (!rows.some((r) => `${r.className}__${r.section}` === key)) {
          const filled = filledMap[key] ?? d.filled ?? 0;
          rows.push({
            _id: d._id,
            session,
            className: d.className,
            section: d.section,
            totalSeats: d.totalSeats ?? 0,
            filled,
            available: (d.totalSeats ?? 0) - filled,
          });
        }
      });

      const sessions = [...new Set([currentSession, ...distinctSessions].filter(Boolean))];

      return res.json({
        success: true,
        data: rows,
        stats: { sessions, currentSession },
      });
    } catch (err) {
      console.error("getAll seatMatrix:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch seat matrix" });
    }
  },

  // PUT /bulk — upsert rows for a session
  saveBulk: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const { session, rows } = req.body;

      if (!session?.trim())
        return res.status(400).json({ success: false, message: "Session is required" });
      if (!Array.isArray(rows) || !rows.length)
        return res.status(400).json({ success: false, message: "Rows are required" });

      const results = [];
      for (const row of rows) {
        if (!row.className?.trim() || !row.section?.trim()) continue;
        const totalSeats = Number(row.totalSeats) || 0;
        const filled = Number(row.filled) || 0;
        const doc = await ActivitySeatMatrix.findOneAndUpdate(
          {
            school: schoolId,
            session: session.trim(),
            className: row.className.trim(),
            section: row.section.trim(),
          },
          {
            totalSeats,
            filled,
            available: computeAvailable(totalSeats, filled),
            ...(row.status && { status: row.status }),
          },
          { new: true, upsert: true, setDefaultsOnInsert: true }
        );
        results.push(doc);
      }

      return res.json({ success: true, message: "Seat matrix saved", data: results });
    } catch (err) {
      console.error("saveBulk seatMatrix:", err);
      return res.status(500).json({ success: false, message: "Unable to save seat matrix" });
    }
  },

  create: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const { session, className, section, totalSeats, filled, status } = req.body;

      if (!session?.trim()) return res.status(400).json({ success: false, message: "Session is required" });
      if (!className?.trim()) return res.status(400).json({ success: false, message: "Class name is required" });
      if (!section?.trim()) return res.status(400).json({ success: false, message: "Section is required" });

      const ts = Number(totalSeats) || 0;
      const f = Number(filled) || 0;
      const doc = await ActivitySeatMatrix.create({
        school: schoolId,
        session: session.trim(),
        className: className.trim(),
        section: section.trim(),
        totalSeats: ts,
        filled: f,
        available: computeAvailable(ts, f),
        status: status || "Open",
      });
      return res.status(201).json({ success: true, message: "Seat matrix row created", data: doc });
    } catch (err) {
      if (err.code === 11000)
        return res.status(400).json({ success: false, message: "Row already exists for this session/class/section" });
      console.error("create seatMatrix:", err);
      return res.status(500).json({ success: false, message: "Unable to create seat matrix row" });
    }
  },

  update: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const b = req.body;
      const set = {};
      if (b.session !== undefined) set.session = b.session.trim();
      if (b.className !== undefined) set.className = b.className.trim();
      if (b.section !== undefined) set.section = b.section.trim();
      if (b.totalSeats !== undefined) set.totalSeats = Number(b.totalSeats) || 0;
      if (b.filled !== undefined) set.filled = Number(b.filled) || 0;
      if (b.status !== undefined) set.status = b.status;

      // Recompute available against the merged values
      const existing = await ActivitySeatMatrix.findOne({ _id: req.params.id, school: schoolId }).lean();
      if (!existing) return res.status(404).json({ success: false, message: "Seat matrix row not found" });
      const totalSeats = set.totalSeats !== undefined ? set.totalSeats : existing.totalSeats;
      const filled = set.filled !== undefined ? set.filled : existing.filled;
      set.available = computeAvailable(totalSeats, filled);

      const updated = await ActivitySeatMatrix.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        { $set: set },
        { new: true }
      );
      return res.json({ success: true, message: "Seat matrix row updated", data: updated });
    } catch (err) {
      if (err.code === 11000)
        return res.status(400).json({ success: false, message: "Row already exists for this session/class/section" });
      console.error("update seatMatrix:", err);
      return res.status(500).json({ success: false, message: "Unable to update seat matrix row" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivitySeatMatrix.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Seat matrix row not found" });
      return res.json({ success: true, message: "Seat matrix row deleted" });
    } catch (err) {
      console.error("remove seatMatrix:", err);
      return res.status(500).json({ success: false, message: "Unable to delete seat matrix row" });
    }
  },
};
