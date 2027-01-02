const ActivityIdCardSettings = require("../../model/schoolActivity/studentIdCard.model");
const MasterConfiguration = require("../../model/masterConfiguration.model");
const ActivityStudentRegistration = require("../../model/schoolActivity/studentRegistration.model");
const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
const Class = require("../../model/class.model");
const Section = require("../../model/section.model");
const School = require("../../model/role/school.model");
const { getAcademicSession } = require("../../utils/academicSession");
const { toId } = require("../../utils/schoolActivityHelpers");
const { sortByRollAsc } = require("../../utils/studentRollSort");

const DEFAULT_SETTINGS = {
  fields: {
    idNo: true,
    admissionNo: true,
    dob: true,
    bloodGroup: true,
    houseName: true,
    logo: true,
    rteLabel: false,
  },
  sizes: { photoWidth: 100, photoHeight: 120, detailFontSize: 12, nameSize: 16 },
  fontColor: "#111827",
  background: "default",
};

module.exports = {
  // GET /settings — returns saved settings or defaults
  getSettings: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      let settings = await ActivityIdCardSettings.findOne({ school: toId(schoolId) }).lean();
      if (!settings) {
        const masterTemplate = await MasterConfiguration.findOne({
          school: toId(schoolId),
          module: "id-card-settings",
          active: { $ne: false },
          "data.isDefault": true,
        }).lean();
        const templateFields = Array.isArray(masterTemplate?.data?.fieldsToShow)
          ? masterTemplate.data.fieldsToShow
          : String(masterTemplate?.data?.fieldsToShow || "").split(/\r?\n|,/).map((v) => v.trim()).filter(Boolean);
        const fieldAlias = {
          "ID No.": "idNo", "Admission No": "admissionNo", "Date of Birth": "dob",
          "Blood Group": "bloodGroup", "House Name": "houseName", "School Logo": "logo",
          "RTE / Staff Kid Label": "rteLabel", "Name": "name",
          "Student's Info": "studentInfo", "Father's Name": "fatherName",
          "Mother's Name": "motherName", "Contact No": "contactNo",
          "Address": "address", "Gender": "gender", "Affiliation No.": "affiliationNo",
        };
        const fields = templateFields.length
          ? Object.fromEntries(templateFields.map((key) => [fieldAlias[key] || key, true]))
          : DEFAULT_SETTINGS.fields;
        settings = {
          school: schoolId,
          ...DEFAULT_SETTINGS,
          fields: {
            ...DEFAULT_SETTINGS.fields,
            ...fields,
            photo: masterTemplate?.data?.showPhoto === true,
            logo: masterTemplate?.data?.showPhoto !== false && (masterTemplate?.data?.showLogo !== false),
            qr: masterTemplate?.data?.showQr === true,
          },
          fontColor: masterTemplate?.data?.primaryColor || DEFAULT_SETTINGS.fontColor,
          sizes: {
            photoWidth: Number(masterTemplate?.data?.photoWidth || DEFAULT_SETTINGS.sizes.photoWidth),
            photoHeight: Number(masterTemplate?.data?.photoHeight || DEFAULT_SETTINGS.sizes.photoHeight),
            detailFontSize: Number(masterTemplate?.data?.detailFontSize || DEFAULT_SETTINGS.sizes.detailFontSize),
            nameSize: Number(masterTemplate?.data?.nameSize || DEFAULT_SETTINGS.sizes.nameSize),
          },
          background: masterTemplate?.data?.background || "none",
          template: masterTemplate ? {
            name: masterTemplate.name,
            frontTemplate: masterTemplate.data?.frontTemplate || "",
            backTemplate: masterTemplate.data?.backTemplate || "",
            secondaryColor: masterTemplate.data?.secondaryColor || "",
          } : null,
          updatedBy: null,
        };
      }
      return res.json({ success: true, data: settings });
    } catch (err) {
      console.error("getSettings idCard:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch ID card settings" });
    }
  },

  // PUT /settings — upsert
  saveSettings: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const { fields, sizes, background, fontColor } = req.body;

      const update = {};
      if (fields !== undefined) update.fields = fields;
      if (sizes !== undefined) update.sizes = sizes;
      if (background !== undefined) update.background = background;
      if (fontColor !== undefined) update.fontColor = fontColor;

      const settings = await ActivityIdCardSettings.findOneAndUpdate(
        { school: schoolId },
        {
          $set: { ...update, updatedBy: req.user._id || req.user.id || null },
          $setOnInsert: {
            fields: DEFAULT_SETTINGS.fields,
            sizes: DEFAULT_SETTINGS.sizes,
            background: DEFAULT_SETTINGS.background,
          },
        },
        { new: true, upsert: true }
      );

      const masterTemplate = await MasterConfiguration.findOne({
        school: schoolId,
        module: "id-card-settings",
        active: { $ne: false },
        "data.isDefault": true,
      });
      if (masterTemplate) {
        masterTemplate.data = {
          ...(masterTemplate.data || {}),
          primaryColor: fontColor || masterTemplate.data?.primaryColor || DEFAULT_SETTINGS.fontColor,
          background: background || masterTemplate.data?.background || "none",
          photoWidth: sizes?.photoWidth || masterTemplate.data?.photoWidth || DEFAULT_SETTINGS.sizes.photoWidth,
          photoHeight: sizes?.photoHeight || masterTemplate.data?.photoHeight || DEFAULT_SETTINGS.sizes.photoHeight,
          detailFontSize: sizes?.detailFontSize || masterTemplate.data?.detailFontSize || DEFAULT_SETTINGS.sizes.detailFontSize,
          nameSize: sizes?.nameSize || masterTemplate.data?.nameSize || DEFAULT_SETTINGS.sizes.nameSize,
          showPhoto: fields?.photo !== false,
          showQr: fields?.qr === true,
        };
        await masterTemplate.save();
      }

      return res.json({ success: true, message: "ID card settings saved", data: settings });
    } catch (err) {
      console.error("saveSettings idCard:", err);
      return res.status(500).json({ success: false, message: "Unable to save ID card settings" });
    }
  },

  // GET /students — StudentAdmission list + dynamic filter options + school info
  getStudents: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const {
        username = "", classId = "", section = "", studentType = "",
        gender = "", rollNo = "", admissionNo = "", idNo = "", search = "",
      } = req.query;

      const [admissions, schoolDoc, classDocs, sectionDocs] = await Promise.all([
        StudentAdmission.find({ school: schoolId, status: { $ne: "Inactive" } })
          .populate("class", "class_text")
          .populate("studentUser", "username email")
          .lean(),
        School.findById(schoolId).select("school_name name school_image address phone affiliationNo regNo principalSignature").lean(),
        Class.find({ school: schoolId }).sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school: schoolId, active: { $ne: false } }).sort({ name: 1 }).lean(),
      ]);

      const allStudents = admissions.map((a) => {
        const name = [a.firstName, a.middleName, a.lastName].filter(Boolean).join(" ") || a.admissionNo || "Student";
        const uName = a.studentUser?.username || a.username || a.studentUser?.email || a.admissionNo || "";
        const transportMode = a.transportOpted || a.busRoute || a.transportMode ? "School Transport" : "Self";
        const isRte = Boolean(a.isRte || a.rte || String(a.category || "").toLowerCase().includes("rte"));
        const isStaffKid = Boolean(a.isStaffKid || a.staffChild || String(a.category || "").toLowerCase().includes("staff"));
        const resolvedCategory = isRte ? "RTE" : isStaffKid ? "Staff's Kid" : a.studentType || "General";

        return {
          id: String(a._id),
          username: uName,
          classId: String(a.class?._id || ""),
          className: a.class?.class_text || "",
          section: a.section || "",
          rollNo: a.rollNumber || "",
          name,
          admissionNo: a.admissionNo || "",
          idNo: a.idNo || a.biometricId || a.admissionNo || "",
          fatherName: a.fatherName || "",
          motherName: a.motherName || "",
          contact: a.mobileNumber || a.mobile || a.phone || a.fatherMobile || "",
          address: [a.presentAddress, a.address, a.city].filter(Boolean).join(", "),
          dob: a.dob || a.dateOfBirth || null,
          gender: a.gender || "",
          bloodGroup: a.bloodGroup || "",
          houseName: a.houseName || a.house || "",
          photo: a.studentPhoto || a.photo || a.image || "",
          transportMode,
          category: resolvedCategory === "General" ? "" : resolvedCategory,
          studentType: resolvedCategory,
        };
      });

      let filtered = allStudents;
      if (username.trim()) {
        const q = username.trim().toLowerCase();
        filtered = filtered.filter((s) => s.username.toLowerCase().includes(q));
      }
      if (classId) filtered = filtered.filter((s) => s.classId === String(classId));
      if (section) filtered = filtered.filter((s) => s.section === String(section));
      if (studentType) filtered = filtered.filter((s) => s.studentType === studentType);
      if (gender) filtered = filtered.filter((s) => String(s.gender).toLowerCase() === String(gender).toLowerCase());
      if (rollNo.trim()) filtered = filtered.filter((s) => String(s.rollNo).toLowerCase().includes(rollNo.trim().toLowerCase()));
      if (admissionNo.trim()) filtered = filtered.filter((s) => s.admissionNo.toLowerCase().includes(admissionNo.trim().toLowerCase()));
      if (idNo.trim()) filtered = filtered.filter((s) => s.idNo.toLowerCase().includes(idNo.trim().toLowerCase()));
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        filtered = filtered.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.username.toLowerCase().includes(q) ||
            s.admissionNo.toLowerCase().includes(q) ||
            s.idNo.toLowerCase().includes(q) ||
            s.rollNo.toLowerCase().includes(q) ||
            s.className.toLowerCase().includes(q) ||
            s.fatherName.toLowerCase().includes(q) ||
            s.motherName.toLowerCase().includes(q) ||
            s.contact.toLowerCase().includes(q)
        );
      }

      const sectionNames = sectionDocs.map((s) => s.name).filter(Boolean);
      const sections = sectionNames.length
        ? sectionNames
        : [...new Set(allStudents.map((s) => s.section).filter(Boolean))].sort();

      const genders = [...new Set(["Male", "Female", ...allStudents.map((s) => s.gender).filter(Boolean)])];
      const studentTypes = ["General", "Staff's Kid", "RTE"];

      filtered = sortByRollAsc(filtered);

      return res.json({
        success: true,
        data: filtered,
        meta: {
          school: {
            name: schoolDoc?.school_name || schoolDoc?.name || "",
            address: schoolDoc?.address || "",
            phone: schoolDoc?.phone || "",
            logo: schoolDoc?.school_image || "",
            affiliationNo: schoolDoc?.affiliationNo || "",
            regNo: schoolDoc?.regNo || "",
            principalSignature: schoolDoc?.principalSignature || "",
            session: getAcademicSession(),
          },
          classes: classDocs.map((c) => ({ _id: String(c._id), class_text: c.class_text })),
          sections,
          genders,
          studentTypes,
        },
      });
    } catch (err) {
      console.error("getStudents idCard:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch students" });
    }
  },

  // GET /card-data/:id — registration + school info + merged settings
  getCardData: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const reg = await ActivityStudentRegistration.findOne({ _id: req.params.id, school: schoolId }).lean();
      if (!reg) return res.status(404).json({ success: false, message: "Registration not found" });

      const [school, settingsDoc] = await Promise.all([
        School.findById(schoolId).select("school_name name school_image address phone").lean(),
        ActivityIdCardSettings.findOne({ school: schoolId }).lean(),
      ]);

      const masterTemplate = !settingsDoc
        ? await MasterConfiguration.findOne({
            school: schoolId,
            module: "id-card-settings",
            active: { $ne: false },
            "data.isDefault": true,
          }).lean()
        : null;

      const settings = {
        fields: settingsDoc?.fields || DEFAULT_SETTINGS.fields,
        sizes: settingsDoc?.sizes || (masterTemplate ? {
          photoWidth: Number(masterTemplate.data?.photoWidth || DEFAULT_SETTINGS.sizes.photoWidth),
          photoHeight: Number(masterTemplate.data?.photoHeight || DEFAULT_SETTINGS.sizes.photoHeight),
          detailFontSize: Number(masterTemplate.data?.detailFontSize || DEFAULT_SETTINGS.sizes.detailFontSize),
          nameSize: Number(masterTemplate.data?.nameSize || DEFAULT_SETTINGS.sizes.nameSize),
        } : DEFAULT_SETTINGS.sizes),
        background: settingsDoc?.background || masterTemplate?.data?.background || DEFAULT_SETTINGS.background,
        fontColor: masterTemplate?.data?.primaryColor || "#111827",
        template: masterTemplate ? {
          name: masterTemplate.name,
          frontTemplate: masterTemplate.data?.frontTemplate || "",
          backTemplate: masterTemplate.data?.backTemplate || "",
          secondaryColor: masterTemplate.data?.secondaryColor || "",
        } : null,
      };

      return res.json({
        success: true,
        data: {
          student: {
            id: reg._id,
            name: reg.childName,
            fatherName: reg.fatherName,
            motherName: reg.motherName,
            className: reg.currentClass,
            section: reg.section,
            rollNo: reg.rollNo || "",
            registrationNo: reg.registrationNo,
            photo: reg.photo,
            dob: reg.dob,
            gender: reg.gender,
            mobile: reg.mobile,
            address: reg.address,
          },
          school: {
            name: school?.school_name || school?.name || "",
            logo: school?.school_image || "",
            address: school?.address || "",
            phone: school?.phone || "",
          },
          settings,
        },
      });
    } catch (err) {
      console.error("getCardData idCard:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch card data" });
    }
  },
};
