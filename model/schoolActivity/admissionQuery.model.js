const mongoose = require("mongoose");
const { getAcademicSession } = require("../../utils/academicSession");

const admissionQuerySchema = new mongoose.Schema(
  {
    school:          { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    enquiryNo:       { type: Number }, // auto-incremented per school
    studentName:     { type: String, required: true, trim: true },
    fatherName:      { type: String, required: true, trim: true },
    fatherContact:   { type: String, trim: true, default: "" },
    motherName:      { type: String, trim: true, default: "" },
    motherContact:   { type: String, trim: true, default: "" },
    classInterested: { type: String, trim: true, default: "" },
    section:         { type: String, trim: true, default: "" },
    dob:             { type: Date, default: null },
    residentialArea: { type: String, trim: true, default: "" },
    fatherEmail:     { type: String, trim: true, default: "" },
    motherEmail:     { type: String, trim: true, default: "" },
    currentSchool:   { type: String, trim: true, default: "" },
    currentClass:    { type: String, trim: true, default: "" },
    source:          { type: String, trim: true, default: "" },
    receiveUpdates:  { type: String, enum: ["Yes", "No"], default: "Yes" },
    active:          { type: Boolean, default: true },
    query:           { type: String, trim: true, default: "" },
    queryDate:       { type: Date, default: Date.now },
    status:          { type: String, trim: true, default: "New" },
    registered:      { type: Boolean, default: false },
    notes:           { type: String, trim: true, default: "" },
    session:         { type: String, default: getAcademicSession },
  },
  { timestamps: true }
);

admissionQuerySchema.pre("save", async function (next) {
  if (this.isNew) {
    const last = await this.constructor
      .findOne({ school: this.school })
      .sort({ enquiryNo: -1 })
      .select("enquiryNo");
    this.enquiryNo = (last?.enquiryNo ?? 0) + 1;
  }
  next();
});

admissionQuerySchema.index({ school: 1, enquiryNo: -1 });
admissionQuerySchema.index({ school: 1, status: 1 });

module.exports = mongoose.model("ActivityAdmissionQuery", admissionQuerySchema);
