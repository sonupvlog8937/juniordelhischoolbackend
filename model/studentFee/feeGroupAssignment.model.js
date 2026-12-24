const mongoose = require("mongoose");

// Fee Group Assignment - assigns one or more fee groups to a student
const assignedGroupSchema = new mongoose.Schema(
  {
    groupId: { type: mongoose.Schema.Types.ObjectId, ref: "StudentFeeGroup", default: null },
    name: { type: String, required: true, trim: true },
    feeTerm: { type: String, default: "", trim: true },
    amount: { type: Number, required: true, default: 0, min: 0 },
  },
  { _id: false }
);

const feeGroupAssignmentSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission", default: null },
    studentName: { type: String, required: true, trim: true },
    admissionNo: { type: String, default: "", trim: true },
    className: { type: String, default: "", trim: true },
    section: { type: String, default: "", trim: true },
    session: { type: String, required: true, trim: true },
    groups: { type: [assignedGroupSchema], default: [] },
    totalAmount: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ["Active", "Inactive"], default: "Active" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

feeGroupAssignmentSchema.index({ school: 1, studentId: 1, session: 1 });
feeGroupAssignmentSchema.index({ school: 1, session: 1, status: 1 });

module.exports = mongoose.model("FeeGroupAssignment", feeGroupAssignmentSchema);
