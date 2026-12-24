const mongoose = require("mongoose");
const { getAcademicSession } = require("../../utils/academicSession");

const visitorsBookSchema = new mongoose.Schema(
  {
    school:           { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    visitorNo:        { type: Number }, // auto-incremented per school
    name:             { type: String, required: true, trim: true },
    phone:            { type: String, trim: true, default: "" },
    visitorType:      { type: String, enum: ["Parent", "Vendor", "Guest", "Interview Candidate", "Interview", "Staff", "Student", "Other"], default: "Parent" },
    numberOfPersons:  { type: Number, default: 1 },
    purpose:          { type: String, default: "", trim: true },
    meetingWith:      { type: String, trim: true, default: "" },
    inTime:           { type: Date, default: Date.now },
    outTime:          { type: Date, default: null },
    date:             { type: Date, default: Date.now },
    vehicleNumber:    { type: String, trim: true, default: "" },
    note:             { type: String, trim: true, default: "" },
    status:           { type: String, enum: ["In", "Out", "Cancelled"], default: "In" },
    session:          { type: String, default: getAcademicSession },
  },
  { timestamps: true }
);

visitorsBookSchema.pre("save", async function (next) {
  if (this.isNew) {
    const last = await this.constructor
      .findOne({ school: this.school })
      .sort({ visitorNo: -1 })
      .select("visitorNo");
    this.visitorNo = (last?.visitorNo ?? 0) + 1;
  }
  next();
});

visitorsBookSchema.index({ school: 1, date: -1 });
visitorsBookSchema.index({ school: 1, status: 1 });

module.exports = mongoose.model("ActivityVisitorBook", visitorsBookSchema);
