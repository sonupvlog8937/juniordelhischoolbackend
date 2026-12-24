const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");

const School = require("../../model/role/school.model");
const Class = require("../../model/class.model");
const ActivityVisitorPurpose = require("../../model/schoolActivity/visitorPurpose.model");
const ActivityVisitorBook = require("../../model/schoolActivity/visitorsBook.model");
const ActivityAdmissionQuery = require("../../model/schoolActivity/admissionQuery.model");
const OnlineAdmission = require("../../model/studentInformation/onlineAdmission.model");
const MasterConfiguration = require("../../model/masterConfiguration.model");

const VISITOR_TYPES = ["Parent", "Staff", "Student", "Vendor", "Guest", "Other"];

const validSchoolId = (id) => mongoose.Types.ObjectId.isValid(id);

// GET /visitor-checkin/info?school=<id>
router.get("/visitor-checkin/info", async (req, res) => {
  try {
    const { school } = req.query;
    if (!validSchoolId(school))
      return res.status(400).json({ success: false, message: "Valid school id is required" });

    const schoolDoc = await School.findById(school).select("school_name name").lean();
    if (!schoolDoc)
      return res.status(404).json({ success: false, message: "School not found" });

    const purposes = await ActivityVisitorPurpose.find({ school, status: "Active" })
      .select("purpose").sort({ purpose: 1 }).lean();

    return res.json({
      success: true,
      data: {
        schoolName: schoolDoc.school_name || schoolDoc.name || "",
        purposes: purposes.map((p) => p.purpose),
        visitorTypes: VISITOR_TYPES,
      },
    });
  } catch (err) {
    console.error("visitor-checkin info:", err);
    return res.status(500).json({ success: false, message: "Unable to fetch check-in info" });
  }
});

// POST /visitor-checkin
router.post("/visitor-checkin", async (req, res) => {
  try {
    const b = req.body || {};
    const { school, name, phone, visitorType, numberOfPersons, purpose, meetingWith, vehicleNumber, note } = b;

    if (!validSchoolId(school))
      return res.status(400).json({ success: false, message: "Valid school id is required" });
    if (!name?.trim())
      return res.status(400).json({ success: false, message: "Name is required" });
    if (!purpose?.trim())
      return res.status(400).json({ success: false, message: "Purpose is required" });

    const schoolDoc = await School.findById(school).select("_id").lean();
    if (!schoolDoc)
      return res.status(404).json({ success: false, message: "School not found" });

    const doc = await ActivityVisitorBook.create({
      school,
      name: name.trim(),
      phone: phone?.trim() || "",
      visitorType: VISITOR_TYPES.includes(visitorType) ? visitorType : "Guest",
      numberOfPersons: Number(numberOfPersons) || 1,
      purpose: purpose.trim(),
      meetingWith: meetingWith?.trim() || "",
      inTime: new Date(),
      date: new Date(),
      vehicleNumber: vehicleNumber?.trim() || "",
      note: note?.trim() || "",
      status: "In",
    });

    return res.status(201).json({
      success: true,
      data: { visitorNo: doc.visitorNo, message: "Checked in successfully" },
    });
  } catch (err) {
    console.error("visitor-checkin create:", err);
    return res.status(500).json({ success: false, message: "Unable to check in visitor" });
  }
});

// GET /admission-form/info?school=<id>
router.get("/admission-form/info", async (req, res) => {
  try {
    const { school } = req.query;
    if (!validSchoolId(school))
      return res.status(400).json({ success: false, message: "Valid school id is required" });

    const schoolDoc = await School.findById(school).select("school_name name").lean();
    if (!schoolDoc)
      return res.status(404).json({ success: false, message: "School not found" });

    let classes = [];
    try {
      const docs = await Class.find({ school }).select("class_text class_num").lean();
      classes = docs
        .map((c) => c.class_text || (c.class_num ? `Class ${c.class_num}` : ""))
        .filter(Boolean)
        .sort();
    } catch (e) {
      console.error("admission-form info classes:", e);
      classes = [];
    }

    return res.json({
      success: true,
      data: {
        schoolName: schoolDoc.school_name || schoolDoc.name || "",
        classes,
      },
    });
  } catch (err) {
    console.error("admission-form info:", err);
    return res.status(500).json({ success: false, message: "Unable to fetch admission form info" });
  }
});

// POST /admission-form
router.post("/admission-form", async (req, res) => {
  try {
    const b = req.body || {};
    const {
      school, studentName, dob, residentialArea, fatherName,
      fatherContact, fatherEmail, motherName, currentSchool,
      currentClass, notes,
    } = b;

    if (!validSchoolId(school))
      return res.status(400).json({ success: false, message: "Valid school id is required" });
    if (!studentName?.trim())
      return res.status(400).json({ success: false, message: "Student name is required" });
    if (!fatherName?.trim())
      return res.status(400).json({ success: false, message: "Father name is required" });
    if (!fatherContact?.trim())
      return res.status(400).json({ success: false, message: "Father contact is required" });
    if (!currentClass?.trim())
      return res.status(400).json({ success: false, message: "Class interested is required" });

    const schoolDoc = await School.findById(school).select("_id").lean();
    if (!schoolDoc)
      return res.status(404).json({ success: false, message: "School not found" });

    const sessions = await MasterConfiguration.find({
      school,
      module: "session",
      active: { $ne: false },
    })
      .sort({ createdAt: -1 })
      .select("name data")
      .lean();
    const currentSession =
      sessions.find((session) =>
        Boolean(session.data?.isCurrentSession || session.data?.isDefault || session.data?.current || session.data?.default)
      ) || sessions[0];
    const sessionName = String(
      currentSession?.name || currentSession?.data?.session || currentSession?.data?.name || ""
    ).trim();

    await ActivityAdmissionQuery.create({
      school,
      studentName: studentName.trim(),
      dob: dob ? new Date(dob) : null,
      residentialArea: residentialArea?.trim() || "",
      fatherName: fatherName.trim(),
      fatherContact: fatherContact.trim(),
      fatherEmail: fatherEmail?.trim() || "",
      motherName: motherName?.trim() || "",
      currentSchool: currentSchool?.trim() || "",
      currentClass: currentClass.trim(),
      classInterested: currentClass.trim(),
      notes: notes?.trim() || "",
      source: "Admission Form",
      status: "New",
      registered: false,
      ...(sessionName && { session: sessionName }),
    });

    return res.status(201).json({ success: true, message: "Enquiry submitted successfully" });
  } catch (err) {
    console.error("admission-form create:", err);
    return res.status(500).json({ success: false, message: "Unable to submit enquiry" });
  }
});

// POST /online-admission — public student admission form (grs online admission)
router.post("/online-admission", async (req, res) => {
  try {
    const b = req.body || {};
    const { school, firstName, lastName, dateOfBirth, gender, classApplied,
      email, mobileNumber, currentAddress, fatherName, motherName, fatherContact,
      motherContact, previousSchool, previousClass, documents } = b;

    if (!validSchoolId(school))
      return res.status(400).json({ success: false, message: "Valid school id is required" });
    if (!firstName?.trim()) return res.status(400).json({ success: false, message: "First name is required" });
    if (!lastName?.trim()) return res.status(400).json({ success: false, message: "Last name is required" });
    if (!dateOfBirth) return res.status(400).json({ success: false, message: "Date of birth is required" });
    if (!gender) return res.status(400).json({ success: false, message: "Gender is required" });
    if (!classApplied?.trim()) return res.status(400).json({ success: false, message: "Class applied is required" });

    const schoolDoc = await School.findById(school).select("_id").lean();
    if (!schoolDoc)
      return res.status(404).json({ success: false, message: "School not found" });

    const doc = await OnlineAdmission.create({
      school,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      dateOfBirth: new Date(dateOfBirth),
      gender,
      classApplied: classApplied.trim(),
      email: email?.trim() || "",
      mobileNumber: mobileNumber?.trim() || "",
      currentAddress: currentAddress?.trim() || "",
      fatherName: fatherName?.trim() || "",
      motherName: motherName?.trim() || "",
      fatherContact: fatherContact?.trim() || "",
      motherContact: motherContact?.trim() || "",
      previousSchool: previousSchool?.trim() || "",
      previousClass: previousClass?.trim() || "",
      documents: documents || [],
      status: "Pending",
    });

    return res.status(201).json({ success: true, message: "Admission application submitted", data: { applicationNo: doc.applicationNo } });
  } catch (err) {
    console.error("online-admission create:", err);
    return res.status(500).json({ success: false, message: "Unable to submit admission application" });
  }
});

module.exports = router;
