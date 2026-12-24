const crypto = require("crypto");
const ParentAccountResource = require("../model/parentAccountResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const genericController = require("./genericResource.controller");

let bcrypt = null;
try {
  bcrypt = require("bcryptjs");
} catch {
  bcrypt = null;
}

const hashPassword = async (plain) => {
  if (bcrypt) {
    const salt = await bcrypt.genSalt(10);
    return bcrypt.hash(plain, salt);
  }
  return crypto.createHash("sha256").update(String(plain)).digest("hex");
};

const getSchoolId = (req) => req.user?.schoolId || req.user?.school || null;
const escapeRegex = (val) => String(val).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

module.exports = {
  list: genericController.list("parentAccounts"),
  create: genericController.create("parentAccounts"),
  update: genericController.update("parentAccounts"),
  remove: genericController.remove("parentAccounts"),

  lookupStudent: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const rawQuery = String(req.query.username || "").trim();
      if (!rawQuery) {
        return res.status(400).json({
          success: false,
          message: "Please enter a student username or admission number",
        });
      }

      const regex = new RegExp(`^${escapeRegex(rawQuery)}$`, "i");
      const student = await StudentAdmission.findOne({
        school,
        $or: [{ username: regex }, { admissionNo: regex }],
      })
        .select(
          "firstName lastName username admissionNo rollNumber class section fatherName motherName guardianName mobileNumber"
        )
        .populate("class", "class_text")
        .lean();

      if (!student) {
        return res.status(404).json({
          success: false,
          message: `No student found for "${rawQuery}"`,
        });
      }

      const studentUsername = student.username || student.admissionNo;
      const derivedParentUsername = `P_${studentUsername}`;

      const parentAccount = await ParentAccountResource.findOne({
        school,
        resource: "parent-accounts",
        $or: [
          { "data.studentId": student._id },
          { "data.parentUsername": derivedParentUsername },
        ],
      }).lean();

      return res.json({
        success: true,
        data: {
          student: {
            _id: student._id,
            name: `${student.firstName || ""} ${student.lastName || ""}`.trim(),
            username: studentUsername,
            admissionNo: student.admissionNo || "-",
            rollNumber: student.rollNumber || "-",
            className: student.class?.class_text || "-",
            section: student.section || "-",
            fatherName: student.fatherName || "-",
            motherName: student.motherName || "-",
            mobileNumber: student.mobileNumber || "-",
          },
          derivedParentUsername,
          parentAccount: parentAccount
            ? {
                _id: parentAccount._id,
                parentUsername: parentAccount.data?.parentUsername || derivedParentUsername,
                status: parentAccount.data?.status || parentAccount.status || "Active",
                updatedAt: parentAccount.updatedAt,
              }
            : null,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to look up student",
        error: error.message,
      });
    }
  },

  manageParentAccount: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { studentId, password, status = "Active" } = req.body || {};

      if (!studentId) {
        return res.status(400).json({ success: false, message: "Student is required" });
      }
      if (!password || String(password).length < 4) {
        return res.status(400).json({
          success: false,
          message: "Password must be at least 4 characters",
        });
      }

      const student = await StudentAdmission.findOne({ _id: studentId, school })
        .populate("class", "class_text")
        .lean();

      if (!student) {
        return res.status(404).json({ success: false, message: "Student not found" });
      }

      const studentUsername = student.username || student.admissionNo;
      const derivedParentUsername = `P_${studentUsername}`;
      const passwordHash = await hashPassword(String(password));

      const existing = await ParentAccountResource.findOne({
        school,
        resource: "parent-accounts",
        $or: [
          { "data.studentId": student._id },
          { "data.parentUsername": derivedParentUsername },
        ],
      }).lean();

      const record = await ParentAccountResource.findOneAndUpdate(
        {
          school,
          resource: "parent-accounts",
          "data.parentUsername": derivedParentUsername,
        },
        {
          school,
          resource: "parent-accounts",
          status: status === "Inactive" ? "Inactive" : "Active",
          createdBy: req.user?.id || req.user?._id || null,
          data: {
            studentId: student._id,
            studentName: `${student.firstName || ""} ${student.lastName || ""}`.trim(),
            studentUsername,
            admissionNo: student.admissionNo || "-",
            className: student.class?.class_text || "-",
            section: student.section || "-",
            parentUsername: derivedParentUsername,
            passwordHash,
            fatherName: student.fatherName || "",
            motherName: student.motherName || "",
            mobileNumber: student.mobileNumber || "",
            status: status === "Inactive" ? "Inactive" : "Active",
            lastPasswordResetAt: new Date().toISOString(),
          },
        },
        { upsert: true, new: true }
      );

      return res.json({
        success: true,
        data: {
          _id: record._id,
          parentUsername: derivedParentUsername,
          status: record.status,
          updatedAt: record.updatedAt,
        },
        message: existing
          ? `Password reset for ${derivedParentUsername}`
          : `Parent account ${derivedParentUsername} created successfully`,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to save parent account",
        error: error.message,
      });
    }
  },
};
