const mongoose = require("mongoose");
const { getAcademicSession } = require("../../utils/academicSession");

const complaintBookSchema = new mongoose.Schema(
  {
    school:        { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    complaintNo:   { type: Number }, // auto-incremented per school
    userLabel:     { type: String, trim: true, default: "" },
    studentId:     { type: mongoose.Schema.ObjectId, index: true },
    createdBy:     { type: mongoose.Schema.ObjectId, index: true },
    admissionNo:   { type: String, trim: true, default: "" },
    name:          { type: String, required: true, trim: true },
    phone:         { type: String, trim: true, default: "" },
    grade:         { type: String, trim: true, default: "" },
    section:       { type: String, trim: true, default: "" },
    complaintType: { type: String, trim: true, default: "" },
    priority:      { type: String, enum: ["Low", "Medium", "High", "Critical"], default: "Medium" },
    message:       { type: String, trim: true, default: "" },
    image:         { type: String, trim: true, default: "" },
    actionStatus:  { type: String, enum: ["Not Set", "Seen", "Initiated", "Progressed", "Resolved", "Pending", "In Progress"], default: "Not Set" },
    assignedTo:    { type: String, trim: true, default: "" },
    note:          { type: String, trim: true, default: "" },
    date:          { type: Date, default: Date.now },
    status:        { type: String, enum: ["Active", "Inactive", "Open", "Closed"], default: "Active" },
    session:       { type: String, default: getAcademicSession },
  },
  { timestamps: true }
);

complaintBookSchema.pre("save", async function (next) {
  if (this.isNew) {
    const last = await this.constructor
      .findOne({ school: this.school })
      .sort({ complaintNo: -1 })
      .select("complaintNo");
    this.complaintNo = (last?.complaintNo ?? 0) + 1;
  }
  next();
});

complaintBookSchema.index({ school: 1, complaintNo: -1 });
complaintBookSchema.index({ school: 1, date: -1 });

module.exports = mongoose.model("ActivityComplaintBook", complaintBookSchema);
