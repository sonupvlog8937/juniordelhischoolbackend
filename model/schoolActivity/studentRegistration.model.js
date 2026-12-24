const mongoose = require("mongoose");
const { getAcademicSession } = require("../../utils/academicSession");

// registrationNo is a Number, auto-incremented per school via pre("save")
// (documented choice: numeric counter like the other School Activity registers).
const studentRegistrationSchema = new mongoose.Schema(
  {
    school:          { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    registrationNo:  { type: Number }, // auto-incremented per school
    childName:       { type: String, required: true, trim: true },
    fatherName:      { type: String, trim: true, default: "" },
    motherName:      { type: String, trim: true, default: "" },
    mobile:          { type: String, trim: true, default: "" },
    gender:          { type: String, enum: ["Male", "Female", "Other"], default: null },
    dob:             { type: Date, default: null },
    nationality:     { type: String, trim: true, default: "Indian" },
    address:         { type: String, trim: true, default: "" },
    presentSchool:   { type: String, trim: true, default: "" },
    currentClass:    { type: String, trim: true, default: "" },
    section:         { type: String, trim: true, default: "" },
    registrationFee: { type: Number, default: 0 },
    photo:           { type: String, default: "" },
    bloodGroup:          { type: String, trim: true, default: "" },
    aadharNo:            { type: String, trim: true, default: "" },
    languagesSpoken:     { type: String, trim: true, default: "" },
    city:                { type: String, trim: true, default: "" },
    pinCode:             { type: String, trim: true, default: "" },
    caste:               { type: String, trim: true, default: "" },
    religion:            { type: String, trim: true, default: "" },
    lastClassAttended:   { type: String, trim: true, default: "" },
    specialNeeds:        { type: String, trim: true, default: "" },
    medicalHistory:      { type: String, trim: true, default: "" },
    aboutChild:          { type: String, trim: true, default: "" },
    emergencyInfo:       { type: mongoose.Schema.Types.Mixed, default: {} },
    vanFacility:         { type: String, trim: true, default: "" },
    mealPreference:      { type: String, trim: true, default: "" },
    schoolShift:         { type: String, trim: true, default: "" },
    paymentMethod:       { type: String, trim: true, default: "" },
    feeDate:             { type: Date, default: null },
    parentsInfo:     { type: mongoose.Schema.Types.Mixed, default: {} },
    guardianInfo:    { type: mongoose.Schema.Types.Mixed, default: {} },
    uploads:         { type: mongoose.Schema.Types.Mixed, default: {} },
    status:          { type: String, enum: ["New", "Admitted", "Cancelled"], default: "New" },
    active:          { type: Boolean, default: true },
    session:         { type: String, default: getAcademicSession },
    admittedAt:      { type: Date, default: null },
  },
  { timestamps: true }
);

studentRegistrationSchema.pre("save", async function (next) {
  if (this.isNew) {
    const last = await this.constructor
      .findOne({ school: this.school })
      .sort({ registrationNo: -1 })
      .select("registrationNo");
    this.registrationNo = (last?.registrationNo ?? 0) + 1;
  }
  next();
});

studentRegistrationSchema.index({ school: 1, registrationNo: -1 });

module.exports = mongoose.model("ActivityStudentRegistration", studentRegistrationSchema);
