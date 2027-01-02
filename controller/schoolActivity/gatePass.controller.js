const ActivityGatePass = require("../../model/schoolActivity/gatePass.model");
const School = require("../../model/role/school.model");
const Teacher = require("../../model/role/teacher.model");
const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
const HumanResource = require("../../model/humanResource.model");
const Accountant = require("../../model/role/accountant.model");
const Librarian = require("../../model/role/librarian.model");
const Receptionist = require("../../model/role/receptionist.model");
const ViceAdmin = require("../../model/role/viceAdmin.model");
const { toId, parsePagination, paginationMeta } = require("../../utils/schoolActivityHelpers");
const { sortByRollAsc } = require("../../utils/studentRollSort");

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };

const periodRange = (period) => {
  const now = new Date();
  if (period === "today") return { $gte: startOfDay(now), $lte: endOfDay(now) };
  if (period === "yesterday") {
    const d = new Date(now); d.setDate(d.getDate() - 1);
    return { $gte: startOfDay(d), $lte: endOfDay(d) };
  }
  if (period === "thisWeek") {
    const d = new Date(now); d.setDate(d.getDate() - d.getDay());
    return { $gte: startOfDay(d), $lte: endOfDay(now) };
  }
  if (period === "thisMonth") {
    return { $gte: new Date(now.getFullYear(), now.getMonth(), 1), $lte: endOfDay(now) };
  }
  return null;
};

module.exports = {
  getAll: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const {
        period = "all", personType = "all", type = "all", status = "all",
        search = "", from = "", to = "", page = 1, limit = 1000,
      } = req.query;
      const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit });

      const filter = { school: schoolId };
      const range = periodRange(period);
      if (range) filter.outDate = range;
      if (personType !== "all") filter.personType = personType;
      if (type !== "all") filter.type = type;
      if (status !== "all") {
        if (status === "Still Out") filter.status = { $in: ["Issued", "Pending", "Approved"] };
        else filter.status = status;
      }

      if (from || to) {
        filter.outDate = filter.outDate || {};
        if (from) filter.outDate.$gte = startOfDay(new Date(from));
        if (to) filter.outDate.$lte = endOfDay(new Date(to));
      }

      if (search.trim()) {
        const rx = { $regex: search.trim(), $options: "i" };
        filter.$or = [
          { personName: rx }, { studentName: rx },
          ...(isNaN(Number(search)) ? [] : [{ passNo: Number(search) }]),
        ];
      }

      const [data, total, pending, issued, returned, schoolDoc, teacherDocs, hrStaffDocs, accountantDocs, librarianDocs, receptionistDocs, viceAdminDocs, studentDocs] = await Promise.all([
        ActivityGatePass.find(filter).sort({ passNo: -1 }).skip(skip).limit(safeLimit),
        ActivityGatePass.countDocuments(filter),
        ActivityGatePass.countDocuments({ school: schoolId, status: "Pending" }),
        ActivityGatePass.countDocuments({ school: schoolId, status: "Issued" }),
        ActivityGatePass.countDocuments({ school: schoolId, status: "Returned" }),
        School.findById(schoolId).select("school_name name").lean(),
        Teacher.find({ school: schoolId }).select("name email phone").sort({ name: 1 }).lean(),
        HumanResource.find({ school: schoolId, resource: { $in: ["add-staff", "manage-staff"] }, status: { $ne: "Inactive" } })
          .select("data.name data.firstName data.lastName data.email data.username data.contactNumber data.whatsappNumber")
          .sort({ "data.name": 1 })
          .lean(),
        Accountant.find({ school: schoolId }).select("name email phone").lean(),
        Librarian.find({ school: schoolId }).select("name email phone").lean(),
        Receptionist.find({ school: schoolId }).select("name email phone").lean(),
        ViceAdmin.find({ school: schoolId }).select("name email phone").lean(),
        StudentAdmission.find({ school: schoolId })
          .populate("class", "class_text")
          .select("firstName middleName lastName admissionNo rollNumber class section mobileNumber mobile")
          .sort({ firstName: 1 })
          .lean(),
      ]);

      const personTypes = ActivityGatePass.schema.path("personType")?.enumValues || ["Staff", "Student", "Other"];
      const staffById = new Map();
      const addStaffOption = (id, name, phone) => {
        if (!id) return;
        const staffId = String(id);
        const staffName = String(name || "").trim();
        if (!staffName || staffById.has(staffId)) return;
        staffById.set(staffId, {
          _id: staffId,
          name: staffName,
          phone: String(phone || "").trim(),
        });
      };

      teacherDocs.forEach((t) => addStaffOption(t._id, t.name || t.email, t.phone));
      hrStaffDocs.forEach((staff) => {
        const d = staff.data || {};
        const name = d.name || [d.firstName, d.lastName].filter(Boolean).join(" ").trim() || d.username || d.email;
        addStaffOption(staff._id, name, d.contactNumber || d.whatsappNumber);
      });
      [...accountantDocs, ...librarianDocs, ...receptionistDocs, ...viceAdminDocs].forEach((staff) =>
        addStaffOption(staff._id, staff.name || staff.email, staff.phone)
      );
      const staffList = [...staffById.values()].sort((a, b) => a.name.localeCompare(b.name));
      const studentList = sortByRollAsc(studentDocs.map((s) => ({
        _id: String(s._id),
        name: [s.firstName, s.middleName, s.lastName].filter(Boolean).join(" ") || s.admissionNo || "Student",
        admissionNo: s.admissionNo || "",
        rollNo: s.rollNumber || "",
        className: s.class?.class_text || "",
        section: s.section || "",
        phone: s.mobileNumber || s.mobile || "",
      })));

      return res.json({
        success: true,
        data,
        stats: {
          total,
          pending,
          issued,
          returned,
          personTypes,
          schoolName: schoolDoc?.school_name || schoolDoc?.name || "",
          staffList,
          studentList,
        },
        pagination: paginationMeta(total, safePage, safeLimit),
      });
    } catch (err) {
      console.error("getAll gatePass:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch gate passes" });
    }
  },

  // Create = issue a pass. Accepts status limited to Pending/Approved/Issued.
  create: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const b = req.body;

      if (!["Staff", "Student", "Other"].includes(b.personType))
        return res.status(400).json({ success: false, message: "Person type must be Staff, Student or Other" });
      if (!b.personName?.trim())
        return res.status(400).json({ success: false, message: "Person name is required" });
      if (!b.reason?.trim())
        return res.status(400).json({ success: false, message: "Reason is required" });

      const status = ["Pending", "Approved", "Issued"].includes(b.status) ? b.status : "Issued";

      const doc = await ActivityGatePass.create({
        school: schoolId,
        personType: b.personType,
        personId: b.personId ? String(b.personId).trim() : "",
        personName: b.personName.trim(),
        phone: b.phone?.trim() || "",
        studentName: b.studentName?.trim() || "",
        className: b.className?.trim() || "",
        section: b.section?.trim() || "",
        rollNo: b.rollNo?.trim() || "",
        type: b.type || "Outing",
        reason: b.reason.trim(),
        destination: b.destination?.trim() || "",
        outDate: b.outDate ? new Date(b.outDate) : new Date(),
        expectedReturn: b.expectedReturn ? new Date(b.expectedReturn) : null,
        status,
        issuedBy: req.user.name || req.user.email || "",
      });
      return res.status(201).json({ success: true, message: "Gate pass created", data: doc });
    } catch (err) {
      console.error("create gatePass:", err);
      return res.status(500).json({ success: false, message: "Unable to create gate pass" });
    }
  },

  update: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const b = req.body;
      const updated = await ActivityGatePass.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        {
          ...(b.personType && { personType: b.personType }),
          ...(b.personName !== undefined && { personName: b.personName.trim() }),
          ...(b.studentName !== undefined && { studentName: b.studentName.trim() }),
          ...(b.className !== undefined && { className: b.className.trim() }),
          ...(b.section !== undefined && { section: b.section.trim() }),
          ...(b.rollNo !== undefined && { rollNo: b.rollNo.trim() }),
          ...(b.type && { type: b.type }),
          ...(b.reason !== undefined && { reason: b.reason.trim() }),
          ...(b.destination !== undefined && { destination: b.destination.trim() }),
          ...(b.outDate && { outDate: new Date(b.outDate) }),
          ...(b.expectedReturn !== undefined && { expectedReturn: b.expectedReturn ? new Date(b.expectedReturn) : null }),
          ...(b.status && { status: b.status }),
        },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Gate pass not found" });
      return res.json({ success: true, message: "Gate pass updated", data: updated });
    } catch (err) {
      console.error("update gatePass:", err);
      return res.status(500).json({ success: false, message: "Unable to update gate pass" });
    }
  },

  markReturn: async (req, res) => {
    try {
      const { returnDate, returnTime } = req.body;
      const updated = await ActivityGatePass.findOneAndUpdate(
        { _id: req.params.id, school: toId(req.user.schoolId) },
        {
          status: "Returned",
          returnDate: returnDate ? new Date(returnDate) : new Date(),
          ...(returnTime !== undefined && { returnTime: returnTime?.trim() || "" }),
        },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Gate pass not found" });
      return res.json({ success: true, message: "Return marked", data: updated });
    } catch (err) {
      console.error("markReturn gatePass:", err);
      return res.status(500).json({ success: false, message: "Unable to mark return" });
    }
  },

  updateStatus: async (req, res) => {
    try {
      const { status } = req.body;
      if (!["Pending", "Approved", "Issued", "Cancelled"].includes(status))
        return res.status(400).json({ success: false, message: "Invalid status" });

      const updated = await ActivityGatePass.findOneAndUpdate(
        { _id: req.params.id, school: toId(req.user.schoolId) },
        { status },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Gate pass not found" });
      return res.json({ success: true, message: "Status updated", data: updated });
    } catch (err) {
      console.error("updateStatus gatePass:", err);
      return res.status(500).json({ success: false, message: "Unable to update status" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivityGatePass.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Gate pass not found" });
      return res.json({ success: true, message: "Gate pass deleted" });
    } catch (err) {
      console.error("remove gatePass:", err);
      return res.status(500).json({ success: false, message: "Unable to delete gate pass" });
    }
  },
};
