const mongoose = require("mongoose");

// Class-wise Fee Schedule - fee heads mapped to class/section for a session
const installmentSchema = new mongoose.Schema(
  {
    termId: { type: mongoose.Schema.Types.ObjectId, ref: "FeeTerm", default: null },
    label: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, default: 0, min: 0 },
    dueDate: { type: Date, default: null },
    order: { type: Number, default: 0 },
  },
  { _id: false }
);

const feeScheduleSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", default: null },
    className: { type: String, required: true, trim: true },
    section: { type: String, default: "", trim: true },
    session: { type: String, required: true, trim: true },
    feeType: { type: String, required: true, trim: true },
    feeGroup: { type: String, default: "", trim: true },
    amount: { type: Number, required: true, default: 0, min: 0 },
    frequency: {
      type: String,
      enum: ["Monthly", "Quarterly", "Half-Yearly", "Annually", "One-Time"],
      default: "Annually",
    },
    dueDate: { type: Date },
    installments: { type: [installmentSchema], default: [] },
    status: { type: String, enum: ["Active", "Inactive"], default: "Active" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

feeScheduleSchema.index({ school: 1, className: 1, session: 1 });
feeScheduleSchema.index({ school: 1, session: 1, status: 1 });

module.exports = mongoose.model("FeeSchedule", feeScheduleSchema);
