const ImportExportResource = require("../model/importExportResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Class = require("../model/class.model");

const resources = new Set(["student-data", "student-biometric"]);

const schoolId = (req) => req.user?.schoolId || req.user?.school || null;

const isValidUtcDate = (year, month, day) => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d;
};

const parseDateSafe = (val) => {
  if (val === null || val === undefined || val === "" || val === 0 || val === "0") {
    return undefined;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? undefined : val;
  }

  const isNumber = typeof val === "number";
  const str = isNumber ? String(val) : String(val).trim();
  if (!str || str === "0") return undefined;

  // Excel serial date numbers (e.g., 46038 -> 2026-01-16) or Unix ms timestamps
  if (isNumber || /^\d+(\.\d+)?$/.test(str)) {
    const num = Number(str);
    if (Number.isFinite(num) && num >= 1 && num < 2958466) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(num) * 86400000);
      return Number.isNaN(d.getTime()) ? undefined : d;
    }
    if (Number.isFinite(num) && num >= 2958466) {
      const d = new Date(num);
      return Number.isNaN(d.getTime()) ? undefined : d;
    }
    return undefined;
  }

  // DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY (with MM/DD/YYYY fallback when second part > 12)
  const dmy = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    let day = Number(dmy[1]);
    let month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month > 12 && day <= 12) {
      [day, month] = [month, day];
    }
    return isValidUtcDate(year, month, day) || undefined;
  }

  // YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD
  const ymd = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    return isValidUtcDate(year, month, day) || undefined;
  }

  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

const normalizeStatus = (val) => {
  const s = String(val || "").trim().toLowerCase();
  if (s === "dropout") return "DROPOUT";
  if (s === "passout") return "PASSOUT";
  return "CURRENTLY STUDYING";
};

const normalizeRow = (rawRow) => {
  const out = {};
  if (!rawRow || typeof rawRow !== "object") return out;
  for (const [key, value] of Object.entries(rawRow)) {
    const trimmedKey = String(key || "").trim();
    if (!trimmedKey) continue;
    out[trimmedKey] = value;
    const snakeKey = trimmedKey.toLowerCase().replace(/[\s-]+/g, "_");
    if (!Object.prototype.hasOwnProperty.call(out, snakeKey)) {
      out[snakeKey] = value;
    }
  }
  return out;
};

const isBlankRow = (rawRow) => {
  if (!rawRow || typeof rawRow !== "object") return true;
  return Object.values(rawRow).every(
    (v) => v === null || v === undefined || String(v).trim() === ""
  );
};

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid import/export resource" });
      }

      const records = await ImportExportResource.find({ school: schoolId(req), resource })
        .sort({ createdAt: -1 })
        .lean();

      return res.json({ success: true, data: records });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load import/export records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid import/export resource" });
      }

      const record = await ImportExportResource.create({
        school: schoolId(req),
        resource,
        data: req.body,
        status: req.body?.status || "Active",
        createdBy: req.user?.id || req.user?._id || null,
      });

      return res.status(201).json({ success: true, data: record, message: "Saved successfully" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to save import/export record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid import/export resource" });
      }

      const deleted = await ImportExportResource.findOneAndDelete({
        _id: id,
        school: schoolId(req),
        resource,
      });

      if (!deleted) {
        return res.status(404).json({ success: false, message: "Record not found" });
      }

      return res.json({ success: true, data: deleted._id, message: "Removed successfully" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to remove import/export record", error: error.message });
    }
  },

  importStudentData: async (req, res) => {
    try {
      const school = schoolId(req);
      const { fileName = "students.xlsx", rows = [] } = req.body || {};

      console.log("===== Import Student Data Request =====");
      console.log("School ID:", school);
      console.log("File Name:", fileName);
      console.log("Total rows received:", rows.length);
      console.log("First row sample:", rows[0]);

      if (!Array.isArray(rows) || rows.length === 0) {
        return res.status(400).json({ success: false, message: "No student rows found in the uploaded file" });
      }

      const classes = await Class.find({ school }).lean();
      console.log("Found classes:", classes.length);
      
      const classMap = new Map(
        classes.map((c) => [String(c.class_text || "").trim().toLowerCase(), c._id])
      );

      let importedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      const rowErrors = [];

      for (let i = 0; i < rows.length; i += 1) {
        if (isBlankRow(rows[i])) continue;
        const r = normalizeRow(rows[i]);
        const firstName = String(r.first_name || r.firstName || "").trim();
        const admissionNo = String(r.admission_no || r.admissionNo || "").trim();
        const classText = String(r.student_class || r.class || "").trim();

        if (!firstName || !admissionNo) {
          skippedCount += 1;
          rowErrors.push(`Row ${i + 2}: first_name and admission_no are required`);
          console.log(`Row ${i + 1} skipped: missing first_name or admission_no`);
          continue;
        }

        let classId = classMap.get(classText.toLowerCase());
        if (!classId && classText) {
          const createdClass = await Class.create({
            school,
            class_text: classText,
            class_num: classes.length + 1,
          });
          classId = createdClass._id;
          classMap.set(classText.toLowerCase(), classId);
          console.log(`Created new class: ${classText}`);
        }

        if (!classId) {
          if (classes[0]?._id) {
            classId = classes[0]._id;
          } else {
            skippedCount += 1;
            rowErrors.push(`Row ${i + 2}: Valid student_class is required`);
            console.log(`Row ${i + 1} skipped: no valid class`);
            continue;
          }
        }

        const studentDoc = {
          school,
          username: String(r.username || "").trim(),
          admissionSession: String(r.admission_session || r.session || "").trim(),
          studentStatus: normalizeStatus(r.student_status),
          admissionNo,
          apaarId: String(r.apaar_id || r.apaarId || "").trim(),
          penNumber: String(r.pen_number || r.penNumber || "").trim(),
          registrationNo: String(r.registration_no || "").trim(),
          ledgerFolioNo: String(r.ledger_folio_no || "").trim(),
          biometricId: String(r.biometric_id || r.biometeric_id || "").trim(),
          biometricShift: String(r.biometric_shift || r.biometeric_shift || "").trim(),
          rollNumber: String(r.roll_no ?? r.rollNumber ?? "").trim(),
          firstName,
          lastName: String(r.last_name || r.lastName || "").trim(),
          aadharNumber: String(r.aadhar_no || r.aadharNumber || "").trim(),
          class: classId,
          section: String(r.section || "").trim(),
          studentType: String(r.student_type || "None").trim() || "None",
          gender: String(r.gender || "").trim(),
          nationality: String(r.nationality || "Indian").trim() || "Indian",
          dateOfBirth: parseDateSafe(r.date_of_birth ?? r.dateOfBirth),
          admissionDate: parseDateSafe(r.admission_date ?? r.admissionDate) || new Date(),
          category: String(r.category || "").trim(),
          religion: String(r.religion || "").trim(),
          caste: String(r.caste || "").trim(),
          disability: String(r.disability || r.dissability || "").trim(),
          whatsappNumber: String(r.whatsapp_number || "").trim(),
          smsNumber: String(r.sms_number || "").trim(),
          otherNumber: String(r.other_number || "").trim(),
          mobileNumber: String(r.sms_number || r.whatsapp_number || r.mobile_number || "").trim(),
          email: String(r.email || "").trim(),
          bloodGroup: String(r.blood_group || "").trim(),
          height: String(r.height_cm || r.height || "").trim(),
          weight: String(r.weight_kg || r.weight || "").trim(),
          house: String(r.house_name || r.house || "").trim(),
          fatherName: String(r.father_name || "").trim(),
          motherName: String(r.mother_name || "").trim(),
          guardianName: String(r.guardian_name || "").trim(),
          address: String(r.student_current_address || r.address || "").trim(),
          permanentAddress: String(r.student_permanent_address || r.permanent_address || "").trim(),
          city: String(r.city || "").trim(),
          state: String(r.state || "").trim(),
          pincode: String(r.pincode || "").trim(),
          hostelRoomType: String(r.hostel_room_type || r.hostelRoomType || "").trim(),
          additionalInfo: String(r.additional_info || "").trim(),
          healthAllergies: String(r.health_allergies || "").trim(),
          recentMedicalIssues: String(r.recent_medical_issues || "").trim(),
          modeOfTransport: String(r.mode_of_transport || "Self").trim() || "Self",
        };

        const existing = await StudentAdmission.findOne({ school, admissionNo }).lean();
        if (existing) {
          await StudentAdmission.findByIdAndUpdate(existing._id, studentDoc);
          updatedCount += 1;
          console.log(`Row ${i + 1}: Updated student ${firstName} (${admissionNo})`);
        } else {
          await StudentAdmission.create(studentDoc);
          importedCount += 1;
          console.log(`Row ${i + 1}: Created student ${firstName} (${admissionNo})`);
        }
      }

      const logRecord = await ImportExportResource.create({
        school,
        resource: "student-data",
        data: {
          fileName,
          totalRows: rows.length,
          importedCount,
          updatedCount,
          skippedCount,
          errors: rowErrors.slice(0, 10),
          uploadedAt: new Date().toISOString(),
        },
        status: "Active",
        createdBy: req.user?.id || req.user?._id || null,
      });

      console.log("===== Import Complete =====");
      console.log(`Imported: ${importedCount}, Updated: ${updatedCount}, Skipped: ${skippedCount}`);

      return res.json({
        success: true,
        data: {
          logRecord,
          importedCount,
          updatedCount,
          skippedCount,
          errors: rowErrors.slice(0, 10),
        },
        message: `Processed ${rows.length} row(s): ${importedCount} imported, ${updatedCount} updated, ${skippedCount} skipped`,
      });
    } catch (error) {
      console.error("===== Import Error =====", error);
      return res.status(500).json({ success: false, message: "Unable to import student data", error: error.message });
    }
  },

  importStudentBiometric: async (req, res) => {
    try {
      const school = schoolId(req);
      const { fileName = "student_biometric.xlsx", rows = [] } = req.body || {};

      if (!Array.isArray(rows) || rows.length === 0) {
        return res.status(400).json({ success: false, message: "No biometric rows found in the uploaded file" });
      }

      let updatedCount = 0;
      let skippedCount = 0;
      const rowErrors = [];

      for (let i = 0; i < rows.length; i += 1) {
        if (isBlankRow(rows[i])) continue;
        const r = normalizeRow(rows[i]);
        const username = String(r.username || "").trim();
        const biometricId = String(r.biometric_id || r.biometeric_id || "").trim();
        const biometricShift = String(r.biometric_shift || r.biometeric_shift || "").trim();

        if (!username || !biometricId) {
          skippedCount += 1;
          rowErrors.push(`Row ${i + 2}: username and biometric_id are required`);
          continue;
        }

        const updated = await StudentAdmission.findOneAndUpdate(
          { school, username: { $regex: `^${username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { biometricId, biometricShift },
          { new: true }
        );

        if (updated) {
          updatedCount += 1;
        } else {
          skippedCount += 1;
          rowErrors.push(`Row ${i + 2}: Student with username "${username}" not found`);
        }
      }

      const logRecord = await ImportExportResource.create({
        school,
        resource: "student-biometric",
        data: {
          fileName,
          totalRows: rows.length,
          updatedCount,
          skippedCount,
          errors: rowErrors.slice(0, 10),
          uploadedAt: new Date().toISOString(),
        },
        status: "Active",
        createdBy: req.user?.id || req.user?._id || null,
      });

      return res.json({
        success: true,
        data: {
          logRecord,
          updatedCount,
          skippedCount,
          errors: rowErrors.slice(0, 10),
        },
        message: `Processed ${rows.length} row(s): ${updatedCount} updated, ${skippedCount} skipped`,
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to import biometric data", error: error.message });
    }
  },
};
