const mongoose = require("mongoose");

const demandBase = {
  school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission", default: null },
  studentName: { type: String, required: true, trim: true },
  admissionNo: { type: String, default: "", trim: true },
  className: { type: String, default: "", trim: true },
  session: { type: String, required: true, trim: true },
  totalAmount: { type: Number, default: 0, min: 0 },
  paidAmount: { type: Number, default: 0, min: 0 },
  balance: { type: Number, default: 0 },
  dueDate: { type: Date },
  status: {
    type: String,
    enum: ["Issued", "Partial", "Paid", "Cancelled"],
    default: "Issued",
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
};

// Fee Demand Notice - demand notice issued to a student for a session
const feeDemandNoticeSchema = new mongoose.Schema(demandBase, { timestamps: true });
feeDemandNoticeSchema.index({ school: 1, session: 1, status: 1 });
feeDemandNoticeSchema.index({ school: 1, studentId: 1 });

// Fee Demand Notice (Term-wise) - demand split by academic term
const feeDemandTermwiseSchema = new mongoose.Schema(
  {
    ...demandBase,
    term: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);
feeDemandTermwiseSchema.index({ school: 1, session: 1, term: 1 });
feeDemandTermwiseSchema.index({ school: 1, studentId: 1 });

module.exports = {
  FeeDemandNotice: mongoose.model("FeeDemandNotice", feeDemandNoticeSchema),
  FeeDemandTermwise: mongoose.model("FeeDemandTermwise", feeDemandTermwiseSchema),
};
