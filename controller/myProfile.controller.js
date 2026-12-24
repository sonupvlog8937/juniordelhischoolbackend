const HumanResource = require("../model/humanResource.model");
const LeaveResource = require("../model/leaveResource.model");
const School = require("../model/role/school.model");
const Teacher = require("../model/role/teacher.model");
const ViceAdmin = require("../model/role/viceAdmin.model");
const Accountant = require("../model/role/accountant.model");
const Receptionist = require("../model/role/receptionist.model");
const Librarian = require("../model/role/librarian.model");
const Student = require("../model/role/student.model");
const Parent = require("../model/role/parent.model");

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const getSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id || null;
const getUserId = (req) => req.user?.id || req.user?._id || null;

const splitName = (fullName = "") => {
  const parts = String(fullName || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
};

const resolveRoleModel = (role = "") => {
  const r = String(role || "").trim().toUpperCase();
  if (r === "SCHOOL") return School;
  if (r === "TEACHER") return Teacher;
  if (r === "VICEADMIN" || r === "VICE_ADMIN") return ViceAdmin;
  if (r === "ACCOUNTANT") return Accountant;
  if (r === "RECEPTIONIST") return Receptionist;
  if (r === "LIBRARIAN") return Librarian;
  if (r === "STUDENT") return Student;
  if (r === "PARENT") return Parent;
  return null;
};

const resolveLoggedInUserDoc = async (req) => {
  const userId = getUserId(req);
  const school = getSchoolId(req);
  const Model = resolveRoleModel(req.user?.role);

  const [userDoc, schoolDoc] = await Promise.all([
    Model && userId ? Model.findById(userId).select("-password").lean() : null,
    school ? School.findById(school).select("school_name owner_name email phone address city state school_image").lean() : null,
  ]);

  return { userDoc, schoolDoc };
};

const findStaffRecordForUser = async (req, userDoc) => {
  const school = getSchoolId(req);
  const userId = getUserId(req);
  const userEmail = String(userDoc?.email || req.user?.email || "").trim().toLowerCase();
  const userUsername = String(userDoc?.username || req.user?.username || "").trim().toLowerCase();
  const userName = String(
    userDoc?.owner_name || userDoc?.name || req.user?.owner_name || req.user?.name || req.user?.username || ""
  )
    .trim()
    .toLowerCase();

  const staffRecords = await HumanResource.find({
    school,
    resource: { $in: ["add-staff", "manage-staff"] },
  }).lean();

  const matched = staffRecords.find((s) => {
    const d = s.data || {};
    if (userId && String(s._id) === String(userId)) return true;
    const sEmail = String(d.email || "").trim().toLowerCase();
    const sUsername = String(d.username || "").trim().toLowerCase();
    const sName = String(
      d.name || `${d.firstName || ""} ${d.lastName || ""}`.trim() || ""
    )
      .trim()
      .toLowerCase();
    if (userEmail && sEmail && sEmail === userEmail) return true;
    if (userUsername && sUsername && sUsername === userUsername) return true;
    if (userName && sName && sName === userName) return true;
    return false;
  });

  return matched || null;
};

module.exports = {
  getMyProfile: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const userId = getUserId(req);
      const year = parseInt(req.query.year, 10) || new Date().getFullYear();

      const { userDoc, schoolDoc } = await resolveLoggedInUserDoc(req);

      const [staffDoc, attendanceDocs, payrollDocs, leaveDocs, leaveTypeDocs] = await Promise.all([
        findStaffRecordForUser(req, userDoc),
        HumanResource.find({ school, resource: "staff-attendance" }).lean(),
        HumanResource.find({ school, resource: "payroll" }).sort({ createdAt: -1 }).lean(),
        LeaveResource.find({
          school,
          resource: { $in: ["apply-leave", "apply-staff", "staff-requests"] },
        })
          .sort({ createdAt: -1 })
          .lean(),
        LeaveResource.find({ school, resource: { $in: ["type", "leave-type"] } }).lean(),
      ]);

      const staffData = staffDoc?.data || {};
      const displayName =
        userDoc?.owner_name ||
        userDoc?.name ||
        staffData.name ||
        req.user?.owner_name ||
        req.user?.name ||
        req.user?.username ||
        "";
      const fallbackName = splitName(displayName);

      const profile = {
        firstName:
          staffData.firstName ||
          (staffData.name ? splitName(staffData.name).firstName : fallbackName.firstName) ||
          "",
        lastName:
          staffData.lastName ||
          (staffData.name ? splitName(staffData.name).lastName : fallbackName.lastName) ||
          "",
        email: userDoc?.email || staffData.email || req.user?.email || "",
        phone:
          staffData.phone ||
          staffData.contactNumber ||
          staffData.mobile ||
          userDoc?.phone ||
          userDoc?.contactNumber ||
          req.user?.phone ||
          "",
        address:
          staffData.address ||
          staffData.permanentAddress ||
          userDoc?.address ||
          "",
        qualification:
          staffData.qualification ||
          userDoc?.qualification ||
          "",
        role: staffData.staffRole || req.user?.role || "",
        schoolName: schoolDoc?.school_name || "",
        username: staffData.username || userDoc?.username || req.user?.username || "",
        designation: staffData.designation || userDoc?.designation || "",
      };

      const fullNameLower = `${profile.firstName} ${profile.lastName}`.trim().toLowerCase();

      // Monthly attendance summary for the requested year
      const attendance = MONTHS.map((month, monthIdx) => ({
        month,
        monthIndex: monthIdx,
        workingDays: 0,
        present: 0,
        absent: 0,
        halfDay: 0,
        late: 0,
        leave: 0,
      }));

      attendanceDocs.forEach((doc) => {
        const d = doc.data || {};
        const docDate = new Date(d.date || doc.createdAt);
        if (Number.isNaN(docDate.getTime()) || docDate.getFullYear() !== year) return;
        const matchesUser =
          (staffDoc && String(d.staffId || "") === String(staffDoc._id)) ||
          (userId && String(d.staffId || "") === String(userId)) ||
          (fullNameLower && String(d.staffName || "").trim().toLowerCase() === fullNameLower);
        if (!matchesUser) return;

        const bucket = attendance[docDate.getMonth()];
        if (!bucket) return;
        bucket.workingDays += 1;
        const st = String(d.status || doc.status || "").toLowerCase();
        if (st === "present") bucket.present += 1;
        else if (st === "absent") bucket.absent += 1;
        else if (st.includes("half")) bucket.halfDay += 1;
        else if (st === "late") bucket.late += 1;
        else if (st === "leave") bucket.leave += 1;
      });

      const payroll = payrollDocs
        .filter((doc) => {
          const d = doc.data || {};
          return (
            (staffDoc && String(d.staffId || "") === String(staffDoc._id)) ||
            (userId && String(d.staffId || "") === String(userId)) ||
            (fullNameLower && String(d.staffName || d.name || "").trim().toLowerCase() === fullNameLower)
          );
        })
        .map((doc) => {
          const d = doc.data || {};
          return {
            _id: doc._id,
            month: d.month || "-",
            year: d.year || "-",
            basicSalary: d.basicSalary ?? d.basic ?? 0,
            totalSalary: d.totalSalary ?? d.netSalary ?? d.salary ?? 0,
            status: d.paymentStatus || d.status || doc.status || "Pending",
            paidOn: d.paidOn || d.paymentDate || "-",
          };
        });

      const leaves = leaveDocs
        .filter((doc) => {
          const d = doc.data || {};
          return (
            (userId && String(doc.createdBy || "") === String(userId)) ||
            (staffDoc && String(d.staffId || "") === String(staffDoc._id)) ||
            (fullNameLower &&
              String(d.applicantName || d.staffName || "").trim().toLowerCase() === fullNameLower)
          );
        })
        .map((doc) => {
          const d = doc.data || {};
          return {
            _id: doc._id,
            type: d.leaveType || d.type || "Leave",
            from: d.fromDate || d.from || "-",
            to: d.toDate || d.to || "-",
            days: d.days ?? 1,
            duration: d.duration || "Full Day",
            status: d.status || doc.status || "Pending",
            reason: d.reason || "",
          };
        });

      const leaveTypes = leaveTypeDocs.length
        ? leaveTypeDocs.map((lt) => lt.data?.name || lt.data?.leaveType).filter(Boolean)
        : ["Casual Leave", "Sick Leave", "Earned Leave"];

      return res.json({
        success: true,
        data: {
          year,
          profile,
          attendance,
          payroll,
          leaves,
          leaveTypes,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load profile",
        error: error.message,
      });
    }
  },

  updateMyProfile: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const userId = getUserId(req);
      const { phone = "", address = "", qualification = "" } = req.body || {};

      const { userDoc } = await resolveLoggedInUserDoc(req);
      const Model = resolveRoleModel(req.user?.role);

      if (Model && userId) {
        const updatePayload = {
          phone: String(phone).trim(),
          address: String(address).trim(),
        };
        if (String(req.user?.role || "").toUpperCase() === "TEACHER") {
          updatePayload.qualification = String(qualification).trim();
        }
        await Model.findByIdAndUpdate(userId, { $set: updatePayload });
      }

      let staffDoc = await findStaffRecordForUser(req, userDoc);
      if (staffDoc) {
        const updated = await HumanResource.findOneAndUpdate(
          { _id: staffDoc._id, school },
          {
            data: {
              ...(staffDoc.data || {}),
              phone: String(phone).trim(),
              contactNumber: String(phone).trim(),
              address: String(address).trim(),
              qualification: String(qualification).trim(),
            },
          },
          { new: true }
        );
        staffDoc = updated;
      } else {
        const displayName =
          userDoc?.owner_name ||
          userDoc?.name ||
          req.user?.owner_name ||
          req.user?.name ||
          req.user?.username ||
          "User";
        const fallbackName = splitName(displayName);
        staffDoc = await HumanResource.create({
          school,
          resource: "add-staff",
          data: {
            firstName: fallbackName.firstName,
            lastName: fallbackName.lastName,
            name: `${fallbackName.firstName} ${fallbackName.lastName}`.trim(),
            email: userDoc?.email || req.user?.email || "",
            phone: String(phone).trim(),
            contactNumber: String(phone).trim(),
            address: String(address).trim(),
            qualification: String(qualification).trim(),
            staffRole: req.user?.role || "SCHOOL",
          },
          status: "Active",
          createdBy: userId,
        });
      }

      return res.json({
        success: true,
        data: {
          phone: staffDoc.data?.phone || String(phone).trim(),
          address: staffDoc.data?.address || String(address).trim(),
          qualification: staffDoc.data?.qualification || String(qualification).trim(),
        },
        message: "Profile updated successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to update profile",
        error: error.message,
      });
    }
  },

  applyMyLeave: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const userId = getUserId(req);
      const { type, from, to, duration = "Full Day", reason = "" } = req.body || {};

      if (!type || !from || !to) {
        return res.status(400).json({
          success: false,
          message: "Leave type, from date, and to date are required",
        });
      }

      const start = new Date(from);
      const end = new Date(to);
      let days = 1;
      if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end >= start) {
        const diffDays = Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1;
        days = duration === "Half Day" ? 0.5 : diffDays;
      }

      const { userDoc } = await resolveLoggedInUserDoc(req);
      const applicantName =
        userDoc?.owner_name ||
        userDoc?.name ||
        req.user?.owner_name ||
        req.user?.name ||
        req.user?.username ||
        "Staff";

      const record = await LeaveResource.create({
        school,
        resource: "apply-leave",
        data: {
          applicantName,
          leaveType: type,
          fromDate: from,
          toDate: to,
          days,
          duration,
          reason: String(reason || "").trim(),
          status: "Pending",
        },
        status: "Pending",
        createdBy: userId,
      });

      return res.status(201).json({
        success: true,
        data: {
          _id: record._id,
          type,
          from,
          to,
          days,
          duration,
          status: "Pending",
          reason: record.data?.reason || "",
        },
        message: "Leave application submitted",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to apply leave",
        error: error.message,
      });
    }
  },

  cancelMyLeave: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { id } = req.params;
      const deleted = await LeaveResource.findOneAndDelete({
        _id: id,
        school,
        resource: "apply-leave",
      });
      if (!deleted) {
        return res.status(404).json({ success: false, message: "Leave record not found" });
      }
      return res.json({ success: true, message: "Leave application cancelled" });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to cancel leave",
        error: error.message,
      });
    }
  },
};
