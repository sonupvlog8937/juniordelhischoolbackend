const mongoose = require("mongoose");
const { getAcademicSession } = require("../../utils/academicSession");

const gatePassSchema = new mongoose.Schema(
  {
    school:          { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    passNo:          { type: Number }, // auto-incremented per school
    personType:      { type: String, enum: ["Staff", "Student", "Other"], required: true },
    personId:        { type: String, trim: true, default: "" },
    personName:      { type: String, required: true, trim: true },
    phone:           { type: String, trim: true, default: "" },
    studentName:     { type: String, trim: true, default: "" },
    className:       { type: String, trim: true, default: "" },
    section:         { type: String, trim: true, default: "" },
    rollNo:          { type: String, trim: true, default: "" },
    type:            { type: String, enum: ["Early Leave", "Outing", "Other"], default: "Outing" },
    reason:          { type: String, required: true, trim: true },
    destination:     { type: String, default: "", trim: true },
    outDate:         { type: Date, default: Date.now },
    expectedReturn:  { type: Date, default: null },
    returnDate:      { type: Date, default: null },
    returnTime:      { type: String, trim: true, default: "" },
    status:          { type: String, enum: ["Pending", "Approved", "Issued", "Returned", "Cancelled"], default: "Pending" },
    session:         { type: String, default: getAcademicSession },
    issuedBy:        { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

// Auto-increment passNo per school before save
gatePassSchema.pre("save", async function (next) {
  if (this.isNew) {
    const last = await this.constructor
      .findOne({ school: this.school })
      .sort({ passNo: -1 })
      .select("passNo");
    this.passNo = (last?.passNo ?? 0) + 1;
  }
  next();
});

gatePassSchema.index({ school: 1, passNo: -1 });
gatePassSchema.index({ school: 1, status: 1 });

module.exports = mongoose.model("ActivityGatePass", gatePassSchema);
