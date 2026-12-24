const ImportExportResource = require("../model/importExportResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Class = require("../model/class.model");

const resources = new Set(["student-data", "student-biometric"]);

const schoolId = (req) => req.user?.schoolId || req.user?.school || null;

const parseDateSafe = (val) => {
  if (!val) return undefined;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

const normalizeStatus = (val) => {
  const s = String(val || "").trim().toLowerCase();
  if (s === "dropout") return "DROPOUT";
  if (s === "passout") return "PASSOUT";
  return "CURRENTLY STUDYING";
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
        const r = rows[i] || {};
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
          registrationNo: String(r.registration_no || "").trim(),
          ledgerFolioNo: String(r.ledger_folio_no || "").trim(),
          biometricId: String(r.biometeric_id || r.biometric_id || "").trim(),
          biometricShift: String(r.biometeric_shift || r.biometric_shift || "").trim(),
          rollNumber: String(r.roll_no ?? r.rollNumber ?? "").trim(),
          firstName,
          lastName: String(r.last_name || r.lastName || "").trim(),
          aadharNumber: String(r.aadhar_no || r.aadharNumber || "").trim(),
          class: classId,
          section: String(r.section || "").trim(),
          studentType: String(r.student_type || "None").trim() || "None",
          gender: String(r.gender || "").trim(),
          nationality: String(r.nationality || "Indian").trim() || "Indian",
          dateOfBirth: parseDateSafe(r.date_of_birth),
          admissionDate: parseDateSafe(r.admission_date) || new Date(),
          category: String(r.category || "").trim(),
          religion: String(r.religion || "").trim(),
          caste: String(r.caste || "").trim(),
          disability: String(r.dissability || r.disability || "").trim(),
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
          address: String(r.student_current_address || "").trim(),
          permanentAddress: String(r.student_permanent_address || "").trim(),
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
        const r = rows[i] || {};
        const username = String(r.username || "").trim();
        const biometricId = String(r.biometeric_id || r.biometric_id || "").trim();
        const biometricShift = String(r.biometeric_shift || r.biometric_shift || "").trim();

        if (!username || !biometricId) {
          skippedCount += 1;
          rowErrors.push(`Row ${i + 2}: username and biometeric_id are required`);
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
