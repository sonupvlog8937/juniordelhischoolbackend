const mongoose = require("mongoose");

const leavingCertificateSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission", required: true, index: true },

    slNo: { type: String, default: "", trim: true },
    certificateNo: { type: String, required: true, trim: true },
    apaarId: { type: String, default: "", trim: true },
    udiseNo: { type: String, default: "", trim: true },
    schoolCode: { type: String, default: "", trim: true },
    boardRegNo: { type: String, default: "", trim: true },
    boardRollNo: { type: String, default: "", trim: true },

    // Student snapshot
    username: { type: String, default: "", trim: true },
    studentName: { type: String, required: true, trim: true },
    admissionNo: { type: String, default: "", trim: true },
    classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", default: null },
    className: { type: String, default: "", trim: true },
    section: { type: String, default: "", trim: true },
    session: { type: String, default: "", trim: true },
    motherName: { type: String, default: "", trim: true },
    fatherName: { type: String, default: "", trim: true },
    dateOfBirth: { type: Date, default: null },
    religion: { type: String, default: "", trim: true },
    nationality: { type: String, default: "INDIAN", trim: true },
    category: { type: String, default: "", trim: true },
    belongsToReserved: { type: String, default: "No", trim: true },
    gender: { type: String, default: "", trim: true },
    firstAdmissionDate: { type: Date, default: null },
    firstAdmissionClass: { type: String, default: "", trim: true },

    // Official 28-point SLC / TC details
    whetherFailed: { type: String, default: "No", trim: true },
    lastStudiedClass: { type: String, default: "", trim: true },
    lastExamResult: { type: String, default: "", trim: true },
    qualifiedForPromotion: { type: String, default: "", trim: true },
    duesPaidUpto: { type: String, default: "", trim: true },
    feeConcessionAvailed: { type: String, default: "", trim: true },
    feeConcessionNature: { type: String, default: "", trim: true },
    totalWorkingDays: { type: String, default: "", trim: true },
    totalPresentDays: { type: String, default: "", trim: true },
    subjectsStudied: { type: String, default: "", trim: true },
    nccScoutDetail: { type: String, default: "NO", trim: true },
    extraCurricular: { type: String, default: "", trim: true },
    generalConduct: { type: String, default: "Good", trim: true },
    reason: { type: String, default: "", trim: true },
    dateOfApplication: { type: Date, default: null },
    dateOfIssue: { type: Date, required: true, default: Date.now, index: true },
    dateOfLeaving: { type: Date, default: null },
    remarks: { type: String, default: "", trim: true },

    issuedBy: { type: String, default: "", trim: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

leavingCertificateSchema.index({ school: 1, dateOfIssue: -1 });
leavingCertificateSchema.index({ school: 1, certificateNo: 1 });

module.exports = mongoose.model("LeavingCertificate", leavingCertificateSchema);
